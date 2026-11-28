/**
 * File import in the browser:
 * read the picked `.json` and `.zip` files, convert them with core, and create
 * each recipe through the normal create (`POST /api/recipes`). A bundled image
 * is resized here and uploaded first (`POST /api/images`).
 *
 * The functions take `fetch` and the resizer as arguments, so the spec runs
 * without a browser.
 */
import { unzipSync } from 'fflate';
import {
	convertUnit,
	expandZip,
	groupIntoUnits,
	imageExtensionFromFilename,
	type ConflictPolicy,
	type ExtractedRecipe,
	type FileEntry,
	type ImageAsset,
	type ImportProblem,
	type ImportUnitResult
} from '@dishdown/core';
import { messagesFor, type Messages } from '#lib/i18n/index.ts';
import { MAX_TITLE, type CreateResult } from '#lib/recipe-edit-types.ts';
import { parseErrorBody } from '#lib/error-codes.ts';
import { errorTextIn } from './error-text.ts';
import { ListRequestError, postOp } from './grocery-client.ts';
import { resizePhoto } from './photo-resize.ts';
import { createRequestFromForm, emptyNewRecipeForm, formFromImport } from './import-form.ts';

/** Above this, a zip is still read but the user is warned it may be slow on a phone. */
export const LARGE_ZIP_BYTES = 100 * 1024 * 1024;

/** A create with a download or an upload can take the server's 15 s fetch limit and more. */
const SLOW_REQUEST_MS = 45_000;

export interface ReadResult {
	entries: FileEntry[];
	problems: ImportProblem[];
	warnings: string[];
}

type ImporterMessages = Messages['importer'];
const EN = (): ImporterMessages => messagesFor('en').importer;

/** A problem from core, with its reason in the page's language. A problem without a code already has one. */
function translateProblem(problem: ImportProblem, m: ImporterMessages): ImportProblem {
	return problem.code ? { ...problem, reason: m[problem.code] } : problem;
}

export async function readPickedFiles(files: readonly File[], m: ImporterMessages = EN()): Promise<ReadResult> {
	const result: ReadResult = { entries: [], problems: [], warnings: [] };
	for (const file of files) {
		const lower = file.name.toLowerCase();
		try {
			if (lower.endsWith('.zip')) {
				const bytes = new Uint8Array(await file.arrayBuffer());
				if (bytes.length > LARGE_ZIP_BYTES) {
					result.warnings.push(m.zipLarge(file.name));
				}
				let unzipped: Record<string, Uint8Array>;
				try {
					unzipped = unzipSync(bytes);
				} catch {
					result.problems.push({ label: file.name, reason: m.zipUnreadable });
					continue;
				}
				const { entries, problem, problemCode } = expandZip(file.name, unzipped);
				if (problem) result.problems.push(translateProblem({ label: file.name, reason: problem, ...(problemCode ? { code: problemCode } : {}) }, m));
				result.entries.push(...entries);
			} else if (lower.endsWith('.json')) {
				result.entries.push({ path: file.name, bytes: new Uint8Array(await file.arrayBuffer()), fromZip: false });
			} else {
				result.problems.push({ label: file.name, reason: m.wrongType });
			}
		} catch {
			result.problems.push({ label: file.name, reason: m.fileUnreadable });
		}
	}
	return result;
}

/** One recipe that the files hold, ready to create. */
export interface PreparedRecipe {
	/** The file path, with "#n" when a file holds several recipes. */
	label: string;
	title: string;
	hasImage: boolean;
	recipe: ExtractedRecipe;
	/** The bundled image of a zip, or null. */
	image: ImageAsset | null;
}

export interface PreparedImport {
	recipes: PreparedRecipe[];
	problems: ImportProblem[];
	warnings: string[];
}

const oneLine = (text: string, max: number): string => text.replace(/\s+/g, ' ').trim().slice(0, max);

/** Groups the files into units and converts each one. A unit that holds no recipe is a problem. */
export function prepareImport(read: ReadResult, m: ImporterMessages = EN()): PreparedImport {
	const { units, problems } = groupIntoUnits(read.entries);
	const recipes: PreparedRecipe[] = [];
	const out: ImportProblem[] = [...read.problems, ...problems.map((p) => translateProblem(p, m))];
	for (const unit of units) {
		const recipe = convertUnit(unit);
		if (!recipe) {
			out.push({ label: unit.label, reason: m.notARecipe });
			continue;
		}
		// The title and the servings are one-line values in the note.
		const clean: ExtractedRecipe = {
			...recipe,
			title: oneLine(recipe.title, MAX_TITLE),
			servings: recipe.servings === null ? null : oneLine(recipe.servings, 50) || null
		};
		recipes.push({ label: unit.label, title: clean.title, hasImage: unit.image !== null, recipe: clean, image: unit.image });
	}
	return { recipes, problems: out, warnings: read.warnings };
}

export interface ImportDeps {
	fetch?: typeof fetch;
	/** The UI text for the messages this module makes. English when absent. */
	messages?: Messages;
	/** Shrinks an image to a JPEG under the server's limit. */
	resize?: (image: Blob) => Promise<Blob>;
}

const MIME_BY_EXTENSION: Record<string, string> = {
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	png: 'image/png',
	webp: 'image/webp',
	gif: 'image/gif',
	avif: 'image/avif',
	bmp: 'image/bmp'
};

/**
 * Resizes a bundled image and uploads it. Answers the server's path for the
 * create. Throws an Error with a message for the user.
 */
export async function uploadBundledImage(image: ImageAsset, title: string, deps: ImportDeps = {}): Promise<string> {
	const all = deps.messages ?? messagesFor('en');
	const m = all.importer;
	const fetcher = deps.fetch ?? fetch;
	const resize = deps.resize ?? ((b: Blob) => resizePhoto(b));
	const ext = imageExtensionFromFilename(image.path) ?? '';
	const source = new Blob([new Uint8Array(image.bytes)], { type: MIME_BY_EXTENSION[ext] ?? '' });
	const blob = await resize(source);
	let res: Response;
	try {
		res = await fetcher(`/api/images?title=${encodeURIComponent(title)}`, {
			method: 'POST',
			headers: { 'content-type': blob.type || 'image/jpeg' },
			body: blob,
			signal: AbortSignal.timeout(SLOW_REQUEST_MS)
		});
	} catch {
		throw new Error(m.noConnection);
	}
	if (!res.ok) {
		let body = null;
		try {
			body = parseErrorBody(await res.json());
		} catch {
			// Not JSON: keep the generic message.
		}
		if (body) throw new ListRequestError(body.message, res.status, body.code, body.params);
		throw new Error(m.imageRefused(res.status));
	}
	const body = (await res.json()) as { path?: unknown };
	if (typeof body.path !== 'string') throw new Error(m.noImagePath);
	return body.path;
}

export interface ImportOptions {
	folder: string;
	policy: ConflictPolicy;
	isCancelled: () => boolean;
	onProgress: (done: number, total: number) => void;
}

export interface ImportRunResult {
	results: ImportUnitResult[];
	/** True when Stop ended the run before every recipe was processed. */
	cancelled: boolean;
}

/**
 * Creates the recipes one at a time, in order. One failure never stops the
 * batch. A taken name under "skip" is a skip; under "keep-both" the server
 * numbers the name.
 */
export async function runImport(recipes: readonly PreparedRecipe[], options: ImportOptions, deps: ImportDeps = {}): Promise<ImportRunResult> {
	const all = deps.messages ?? messagesFor('en');
	const m = all.importer;
	const fetcher = deps.fetch ?? fetch;
	const errorText = (e: unknown): string => errorTextIn(all, e);
	const folder = options.folder.trim().replace(/^\/+|\/+$/g, '');
	const results: ImportUnitResult[] = [];
	let cancelled = false;
	for (let i = 0; i < recipes.length; i++) {
		if (options.isCancelled()) {
			cancelled = true;
			break;
		}
		options.onProgress(i, recipes.length);
		const item = recipes[i]!;
		const warnings: string[] = [];
		try {
			let image = item.recipe.heroImage ?? '';
			if (item.image) {
				try {
					image = await uploadBundledImage(item.image, item.title, deps);
				} catch (e) {
					warnings.push(m.imageNotImported(errorText(e)));
				}
			}
			const form = { ...formFromImport({ ...emptyNewRecipeForm(), folder }, item.recipe), image };
			const req = createRequestFromForm(form, all.recipeForm);
			if (typeof req === 'string') {
				results.push({ label: item.label, status: 'failed', title: item.title, reason: req, warnings });
				continue;
			}
			const created = await postOp<CreateResult>(
				'/api/recipes',
				{ ...req, ifTaken: options.policy === 'keep-both' ? 'number' : 'refuse' },
				fetcher,
				SLOW_REQUEST_MS
			);
			results.push({ label: item.label, status: 'imported', title: created.title, slug: created.slug, warnings });
		} catch (e) {
			if (e instanceof ListRequestError && e.status === 409 && options.policy === 'skip') {
				results.push({ label: item.label, status: 'skipped', title: item.title, reason: errorText(e), warnings });
			} else {
				results.push({ label: item.label, status: 'failed', title: item.title, reason: errorText(e), warnings });
			}
		}
	}
	options.onProgress(results.length, recipes.length);
	return { results, cancelled };
}
