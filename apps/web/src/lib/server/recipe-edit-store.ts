/**
 * The structured editor, the Markdown editor, rename and "New recipe".
 * Every write runs in the per-note queue it shares
 * with the cook history, reads the file again in its turn and checks it
 * against what the page loaded:
 * - a structured save checks each changed section against its snapshot
 *   (core's applySectionEdits), and writes frontmatter keys in place;
 * - a Markdown save replaces the whole file, so it checks the hash of the
 *   whole file.
 * A rename (opt-in, Decided) moves the file and rewrites `recipe_path` and
 * `recipe_title` in the plan and the shopping list in one transaction. When
 * that transaction fails, the file is moved back. It also renames the note's
 * `# Title` heading when that heading had the old name (#93).
 */
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
	FrontmatterWriteError,
	applySectionEdits,
	buildRecipeNote,
	fieldEditKeyChanges,
	loadRecipeForEdit,
	localDateTime,
	parseFrontmatter,
	planRenameLinks,
	renameTitleHeading,
	type RenameLinkPlan,
	sectionHeadings,
	setFrontmatterKeys,
	titleToFilename,
	todayPlanDate,
	type ExtractedRecipe,
	type RecipeBoxSettings
} from '@dishdown/core';
import { titleFromPath } from './recipe-parse.ts';
import type { ErrorCode, ErrorParams } from '#lib/error-codes.ts';
import { MAX_PHOTO_BYTES, PHOTO_TYPES } from '#lib/history-types.ts';
import {
	CONFLICT_MESSAGE,
	IMPORT_IMAGE_DIR,
	UPLOAD_PATH,
	minutesFromText,
	type CreateRequest,
	type CreateResult,
	type EditData,
	type EditOp,
	type DeleteResult,
	type EditResult,
	type LinkUpdateSummary
} from '#lib/recipe-edit-types.ts';
import { transaction } from './db.ts';
import type { GroceryStore } from './grocery-store.ts';
import { sniffImage } from './image-sniff.ts';
import type { NoteLocks } from './note-locks.ts';
import type { RecipeIndex } from './recipe-index.ts';
import { checkRecipePath, RecipePathError, type RecipeStore } from './recipe-store.ts';
import { applyLinkUpdate, dataPathOfRecipe, planLinkUpdate, scanNotes, summarizePlan } from './link-update.ts';

/** A refused edit: an English message, the HTTP status, and a code for the page's text (`lib/error-codes.ts`). */
export class EditError extends Error {
	constructor(
		readonly code: ErrorCode,
		message: string,
		readonly status = 400,
		readonly params?: ErrorParams
	) {
		super(message);
	}
}


export function textHash(text: string): string {
	return createHash('sha256').update(text, 'utf8').digest('hex');
}

const NAME_TAKEN = 'A recipe with this name already exists in that folder. Nothing was saved.';
const IMAGE = { what: 'image' } as const;

function folderOf(path: string): string {
	const i = path.lastIndexOf('/');
	return i < 0 ? '' : path.slice(0, i);
}

function joinPath(folder: string, name: string): string {
	return folder ? `${folder}/${name}` : name;
}

function isExists(e: unknown): boolean {
	return (e as NodeJS.ErrnoException)?.code === 'EEXIST';
}

/** A number of minutes for the template. The request was checked by parseCreateRequest, so text it cannot read gives null. */
function minutes(text: string): number | null {
	return minutesFromText(text) ?? null;
}

export class RecipeEditStore {
	constructor(
		private readonly locks: NoteLocks,
		private readonly index: RecipeIndex,
		private readonly store: RecipeStore,
		private readonly settings: RecipeBoxSettings,
		private readonly db: DatabaseSync,
		private readonly grocery: GroceryStore,
		private readonly timeZone?: string,
		/** Downloads an imported image into images/; answers its note path, or null to keep the URL. */
		private readonly saveImage?: (url: string, title: string) => Promise<string | null>,
		/** File import: the data folder, for uploaded images (`saveUpload`); a rename's link update (#127) scans it. */
		private readonly dataDir?: string,
		/** Runs after a rename's link update wrote a note outside `recipes/` (pantry.md, aisles.md): the stores reload. */
		private readonly afterDataNote: () => Promise<unknown> = async () => undefined
	) {}

	/** What renaming the recipe with this slug to `title` would do to the links in other notes (#127). */
	async previewLinks(slug: string, title: string): Promise<LinkUpdateSummary> {
		const recipe = this.index.bySlug(slug);
		if (!recipe) throw new EditError('recipeNotFound', 'Recipe not found.', 404);
		const newPath = this.renamedPath(recipe.path, title);
		const empty: LinkUpdateSummary = { notes: 0, lines: 0, skipped: [], unresolved: [] };
		if (!this.dataDir || newPath === recipe.path) return empty;
		const plan = await planLinkUpdate(this.dataDir, recipe.path, newPath);
		return summarizePlan(plan, dataPathOfRecipe(recipe.path));
	}

	/** The form data for the recipe with this slug, read from the file now. */
	async load(slug: string): Promise<EditData> {
		const recipe = this.index.bySlug(slug);
		if (!recipe) throw new EditError('recipeNotFound', 'Recipe not found.', 404);
		let text: string;
		try {
			text = await this.store.read(recipe.path);
		} catch {
			throw new EditError('recipeNotFound', 'Recipe not found.', 404);
		}
		const lf = text.replace(/\r\n/g, '\n');
		return {
			slug,
			path: recipe.path,
			title: recipe.title,
			folder: folderOf(recipe.path),
			base: textHash(text),
			markdown: lf,
			edit: loadRecipeForEdit(text, parseFrontmatter(lf).data, this.settings)
		};
	}

	/** Folders that hold recipes now, "" (the top) first. */
	folders(): string[] {
		const set = new Set<string>(['']);
		for (const r of this.index.all()) {
			const parts = r.path.split('/').slice(0, -1);
			for (let i = 1; i <= parts.length; i++) set.add(parts.slice(0, i).join('/'));
		}
		return [...set].sort((a, b) => a.localeCompare(b));
	}

	async apply(slug: string, op: EditOp): Promise<EditResult | DeleteResult> {
		const recipe = this.index.bySlug(slug);
		if (!recipe) throw new EditError('recipeNotFound', 'Recipe not found.', 404);
		const path = recipe.path;
		if (op.op === 'delete') return this.remove(path, op.base);
		const newPath = op.renameTo === null ? path : this.renamedPath(path, op.renameTo);

		let finalPath: string;
		let linkPlan: RenameLinkPlan | null = null;
		try {
			finalPath = await this.locks.serialAll([path, newPath], async () => {
				// A taken name refuses the whole save, so nothing changes and the user can
				// pick another name. A case-only rename is the same file on Windows.
				const otherFile = newPath.toLowerCase() !== path.toLowerCase();
				if (otherFile && (await this.store.mtime(newPath)) !== null) throw new EditError('nameTaken', NAME_TAKEN, 409);
				let text: string;
				try {
					text = await this.store.read(path);
				} catch {
					throw new EditError('recipeNotFound', 'Recipe not found.', 404);
				}
				let out = op.op === 'save' ? this.applySave(text, op) : this.applyMarkdown(text, op);
				// The page hides the # Title heading only while it matches the file name (#93).
				if (newPath !== path) out = renameTitleHeading(out, titleFromPath(path), titleFromPath(newPath));
				// #127: the plan is made on the notes as they are now, with this note's new text;
				// its own links to itself change here, the other notes after this turn.
				if (newPath !== path && op.updateLinks && this.dataDir) {
					const self = dataPathOfRecipe(path);
					const notes = (await scanNotes(this.dataDir)).map((n) => (n.path === self ? { path: n.path, text: out } : n));
					linkPlan = planRenameLinks(notes, self, dataPathOfRecipe(newPath));
					const own = linkPlan.notes.find((n) => n.path === self);
					if (own) out = own.after;
				}
				if (out !== text) await this.store.write(path, out);
				if (newPath !== path) await this.move(path, newPath);
				return newPath;
			});
		} finally {
			// Also after a failed rename: the content may be written already.
			await this.index.sync();
		}

		// The other notes, each in its own turn: never while this rename holds its two locks.
		let links: LinkUpdateSummary | undefined;
		const plan = linkPlan as RenameLinkPlan | null;
		if (plan && this.dataDir) {
			links = await applyLinkUpdate(plan, dataPathOfRecipe(path), {
				locks: this.locks,
				store: this.store,
				dataDir: this.dataDir,
				afterDataNote: this.afterDataNote
			});
			if (links.notes > 0) await this.index.sync();
		}

		if (finalPath !== path) this.grocery.notifyChanged();
		const now = this.index.byFilePath(finalPath);
		if (!now) throw new EditError('readBack', 'The recipe was saved, but it could not be read back. Check the file.', 500, { action: 'saved' });
		return links ? { slug: now.slug, links } : { slug: now.slug };
	}

	/**
	 * Saves an image for file import under `images/imported/` with a server-made
	 * name, and answers its path for a CreateRequest. The bytes must be a JPEG,
	 * WebP or PNG, and their type must be the declared one.
	 */
	async saveUpload(bytes: Uint8Array, contentType: string | null, title: string): Promise<{ path: string }> {
		if (!this.dataDir) throw new Error('RecipeEditStore has no data folder.');
		if (bytes.length === 0) throw new EditError('uploadEmpty', 'The image is empty.', 400, IMAGE);
		if (bytes.length > MAX_PHOTO_BYTES) throw new EditError('uploadTooLarge', `The image is larger than ${MAX_PHOTO_BYTES / 1024} KB.`, 413, { ...IMAGE, kb: MAX_PHOTO_BYTES / 1024 });
		const sniffed = sniffImage(bytes);
		const declared = contentType?.split(';')[0]?.trim().toLowerCase() ?? '';
		if (!sniffed || sniffed !== declared || !Object.hasOwn(PHOTO_TYPES, sniffed)) throw new EditError('uploadType', 'The image must be a JPEG, WebP or PNG image.', 415, IMAGE);
		const stem =
			title
				.normalize('NFD')
				.replace(/\p{M}/gu, '')
				.toLowerCase()
				.replace(/[^a-z0-9]+/g, '-')
				.replace(/^-+|-+$/g, '')
				.slice(0, 40)
				.replace(/-+$/, '') || 'recipe';
		const name = `${stem}-${randomBytes(4).toString('hex')}.${PHOTO_TYPES[sniffed]}`;
		await mkdir(join(this.dataDir, ...IMPORT_IMAGE_DIR.split('/')), { recursive: true });
		await writeFile(join(this.dataDir, ...IMPORT_IMAGE_DIR.split('/'), name), bytes, { flag: 'wx' });
		await this.index.sync(); // the attachment scan learns the new file
		return { path: `${IMPORT_IMAGE_DIR}/${name}` };
	}

	/** Deletes an uploaded image that no indexed note refers to. Never throws. */
	private async discardUpload(path: string): Promise<void> {
		if (!this.dataDir || !UPLOAD_PATH.test(path)) return;
		try {
			await this.index.sync();
			if (this.index.all().some((r) => r.heroValue === path)) return;
			await unlink(join(this.dataDir, ...path.split('/')));
			await this.index.sync(); // the attachment scan forgets the file
		} catch {
			// Already gone, or locked: the create failed either way.
		}
	}

	async create(req: CreateRequest): Promise<CreateResult> {
		const upload = UPLOAD_PATH.test(req.image) ? req.image : null;
		const state = { written: false };
		try {
			return await this.createNote(req, upload, state);
		} catch (e) {
			// A failed create leaves no upload behind (a written note keeps its image).
			if (upload && !state.written) await this.discardUpload(upload);
			throw e;
		}
	}

	private async createNote(req: CreateRequest, upload: string | null, state: { written: boolean }): Promise<CreateResult> {
		const folder = req.folder;
		const baseName = titleToFilename(req.title);
		const pathFor = (n: number): string => joinPath(folder, `${n === 1 ? baseName : `${baseName} (${n})`}.md`);
		const titleFor = (n: number): string => (n === 1 ? baseName : `${baseName} (${n})`);
		const maxTries = req.ifTaken === 'number' ? 99 : 1;
		try {
			checkRecipePath(pathFor(1));
		} catch (e) {
			if (e instanceof RecipePathError) throw new EditError('badFileName', 'The folder or the title has characters that a file name cannot have.');
			throw e;
		}
		if (upload && !(await this.uploadExists(upload))) throw new EditError('uploadMissing', 'The image is not on the server. Upload it again.', 400, IMAGE);

		// One queue per base name: the choice of a free name and the write happen in
		// it, so two requests for the same title cannot take the same number.
		const { path, title } = await this.locks.serial(pathFor(1), async () => {
			let heroImage: string | null = null;
			let downloaded = false;
			for (let n = 1; n <= maxTries; n++) {
				const path = pathFor(n);
				if ((await this.store.mtime(path)) !== null) continue;
				// Checked before the download, so a taken name leaves no image file behind.
				if (!downloaded) {
					heroImage = req.image || null;
					if (heroImage && !upload && this.saveImage) heroImage = (await this.saveImage(heroImage, req.title)) ?? heroImage;
					downloaded = true;
				}
				const note = this.buildNote(req, titleFor(n), heroImage);
				try {
					await this.store.create(path, note);
				} catch (e) {
					if (isExists(e)) continue; // another writer took the name since the check
					throw e;
				}
				state.written = true;
				return { path, title: titleFor(n) };
			}
			throw new EditError('nameTaken', 'A recipe with this name already exists in that folder.', 409);
		});
		await this.index.sync();
		const now = this.index.byFilePath(path);
		if (!now) throw new EditError('readBack', 'The recipe was created, but it could not be read back. Check the file.', 500, { action: 'created' });
		return { slug: now.slug, title };
	}

	private async uploadExists(path: string): Promise<boolean> {
		if (!this.dataDir) return false;
		try {
			return (await stat(join(this.dataDir, ...path.split('/')))).isFile();
		} catch {
			return false;
		}
	}

	private buildNote(req: CreateRequest, title: string, heroImage: string | null): string {
		const recipe: ExtractedRecipe = {
			title,
			description: req.description,
			heroImage,
			servings: req.servings || null,
			prepTime: minutes(req.prepTime),
			cookTime: minutes(req.cookTime),
			totalTime: minutes(req.totalTime),
			ingredientGroups: req.ingredients,
			instructionGroups: req.steps,
			notesGroups: [],
			sourceUrl: req.sourceUrl,
			calories: req.calories,
			protein: req.protein,
			fat: req.fat,
			carbs: req.carbs
		};
		// The documented note shape (#97): core writes the frontmatter, the tags
		// with the edit form's writer, and `created` in the server's time zone.
		const now = new Date();
		let note = buildRecipeNote(recipe, this.settings, {
			useRecipeMd: req.recipeMd,
			today: todayPlanDate(now, this.timeZone),
			created: localDateTime(now, this.timeZone),
			tags: req.tags
		});
		if (req.notes) note = `${note.replace(/\n*$/, '\n')}\n## ${this.settings.notesHeading}\n\n${req.notes}\n`;
		return note;
	}

	private renamedPath(path: string, title: string): string {
		const next = joinPath(folderOf(path), `${titleToFilename(title)}.md`);
		try {
			return checkRecipePath(next);
		} catch (e) {
			if (e instanceof RecipePathError) throw new EditError('badFileName', 'The new title has characters that a file name cannot have.');
			throw e;
		}
	}

	private applySave(text: string, op: Extract<EditOp, { op: 'save' }>): string {
		const result = applySectionEdits(text, op.sections, sectionHeadings(this.settings));
		if (result.kind === 'conflict') throw new EditError('conflict', CONFLICT_MESSAGE, 409);
		const fm = parseFrontmatter(result.content.replace(/\r\n/g, '\n'));
		const changes = fieldEditKeyChanges(fm.data, this.settings, op.fields);
		if (Object.keys(changes).length === 0) return result.content;
		if (fm.error) throw new EditError('frontmatterFields', 'The frontmatter is not valid YAML, so the fields cannot be changed. Use "Edit as Markdown".');
		try {
			return setFrontmatterKeys(result.content, changes);
		} catch (e) {
			if (e instanceof FrontmatterWriteError) throw new EditError('noteNotChanged', `The note was not changed: ${e.message}`, 400, { detail: e.message });
			throw e;
		}
	}

	private applyMarkdown(text: string, op: Extract<EditOp, { op: 'markdown' }>): string {
		if (textHash(text) !== op.base) throw new EditError('conflict', CONFLICT_MESSAGE, 409);
		const parsed = parseFrontmatter(op.text);
		if (parsed.error) throw new EditError('frontmatterInvalid', `The frontmatter is not valid YAML: ${parsed.error}`, 400, { detail: parsed.error });
		// The editor works in LF; a CRLF note stays CRLF.
		return text.includes('\r\n') ? op.text.replace(/\n/g, '\r\n') : op.text;
	}

	/**
	 * Moves the note to the trash when it is still the version the page loaded
	 * (`base`). Plan entries, list rows and share links stay: they show the
	 * recipe as missing, and the relinker follows the note if it comes back
	 * (`recipe-relink.ts`). Images and cook photos stay too.
	 */
	private async remove(path: string, base: string): Promise<DeleteResult> {
		const stamp = new Date().toISOString().replace(/[:.]/g, '-');
		let trash: string;
		try {
			trash = await this.locks.serial(path, async () => {
				let text: string;
				try {
					text = await this.store.read(path);
				} catch {
					throw new EditError('recipeNotFound', 'Recipe not found.', 404);
				}
				if (textHash(text) !== base) throw new EditError('conflict', CONFLICT_MESSAGE, 409);
				return this.store.trash(path, stamp);
			});
		} finally {
			await this.index.sync();
		}
		this.grocery.notifyChanged();
		return { slug: null, trash };
	}

	private async move(from: string, to: string): Promise<void> {
		try {
			await this.store.rename(from, to);
		} catch (e) {
			if (isExists(e)) throw new EditError('nameTakenOthersSaved', 'A recipe with this name already exists in that folder. The other changes were saved.', 409);
			throw e;
		}
		const title = to.slice(to.lastIndexOf('/') + 1).replace(/\.md$/i, '').normalize('NFC');
		try {
			transaction(this.db, () => {
				for (const table of ['plan_entry', 'grocery_contribution', 'share_link']) {
					this.db.prepare(`UPDATE ${table} SET recipe_path = ?, recipe_title = ? WHERE recipe_path = ?`).run(to, title, from);
				}
			});
		} catch (e) {
			await this.store.rename(to, from);
			throw e;
		}
	}
}
