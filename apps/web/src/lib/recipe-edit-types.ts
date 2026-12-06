/**
 * The structured editor and the "New recipe" form:
 * page data, the operations the API takes, and their validation. Shared by
 * the server and the client.
 */
import { minutesFromText, normaliseTag, type EditableRecipe, type FieldEdits, type ImportedGroup, type SectionEdit, type SectionStyle } from '@dishdown/core';
import { isRecord } from '#lib/is-record.ts';

/** The "New recipe" time fields and the message for text that is not a duration. */
export const TIME_ERRORS = {
	prepTime: 'The prep time must be a duration such as "45", "45 min" or "1h30".',
	cookTime: 'The cook time must be a duration such as "45", "45 min" or "1h30".',
	totalTime: 'The total time must be a duration such as "45", "45 min" or "1h30".'
} as const;

/**
 * A time field as whole minutes: core's, so the forms write what the read side
 * reads. Empty text and zero give null; text that is not a duration gives undefined.
 */
export { minutesFromText } from '@dishdown/core';

export interface EditData {
	slug: string;
	path: string;
	title: string;
	/** The folder below recipes/, "" for the top. */
	folder: string;
	/** SHA-256 of the file text; the Markdown save checks it. */
	base: string;
	/** The whole file, LF line endings. */
	markdown: string;
	edit: EditableRecipe;
}

/** The edit page's data: the note, and the tags of all recipes for the suggestions. */
export interface EditPageData extends EditData {
	knownTags: string[];
}

export interface NewRecipeData {
	/** Folders that hold recipes now, "" first. */
	folders: string[];
}

/** The New recipe page's data: the folders, and the tags of all recipes for the suggestions. */
export interface NewRecipePageData extends NewRecipeData {
	knownTags: string[];
	/** True when the server has AI import set up (#43): the page shows the photo and "Read with AI". */
	aiImport: boolean;
}

export type EditOp =
	| { op: 'save'; sections: SectionEdit[]; fields: FieldEdits; renameTo: string | null; updateLinks?: boolean }
	| { op: 'markdown'; base: string; text: string; renameTo: string | null; updateLinks?: boolean }
	/** Moves the note to the data folder's trash/. `base` as for 'markdown'. */
	| { op: 'delete'; base: string; renameTo: null };

export interface CreateRequest {
	title: string;
	folder: string;
	recipeMd: boolean;
	description: string;
	servings: string;
	prepTime: string;
	cookTime: string;
	totalTime: string;
	ingredients: ImportedGroup[];
	steps: ImportedGroup[];
	notes: string;
	/** The page a recipe was imported from (http or https), or "". */
	sourceUrl: string;
	/**
	 * An http(s) image URL. The server downloads it into images/; on failure the note keeps the URL.
	 * File import: or the path that `POST /api/images` answered (`UPLOAD_PATH`), used as it is.
	 */
	image: string;
	calories: number | null;
	protein: number | null;
	fat: number | null;
	carbs: number | null;
	/** The tags, without `#`, in order. Empty for none. */
	tags: string[];
	/**
	 * File import: what to do when the name is taken. 'refuse' (the default) answers 409;
	 * 'number' takes the first free `Title (2)`, `Title (3)`, ...
	 */
	ifTaken?: 'refuse' | 'number';
}

/** Where imported images go, below the data folder. */
export const IMPORT_IMAGE_DIR = 'images/imported';
/** The path of an image that file import uploaded (`POST /api/images`). */
export const UPLOAD_PATH = /^images\/imported\/[a-z0-9-]{1,60}\.(?:jpg|webp|png)$/;

/** What a save or a create answers: the recipe's slug (new after a rename). */
export interface EditResult {
	slug: string;
	/** A rename with `updateLinks` (#127): what it did to the links in other notes. */
	links?: LinkUpdateSummary;
}

/** The links a rename changes or would change in other notes (#127). Paths are relative to the data folder. */
export interface LinkUpdateSummary {
	/** Notes written (or, in a preview, to write), and their changed lines. */
	notes: number;
	lines: number;
	/** Notes that changed between the scan and the write, so they were not written. */
	skipped: string[];
	/** Links that name the old title but could also name another note: left as they are. */
	unresolved: { path: string; line: number; text: string }[];
}

/** What a delete answers: no slug, and where the note went, relative to the data folder. */
export interface DeleteResult {
	slug: null;
	trash: string;
}

/** What a create answers: the slug and the final title (numbered when `ifTaken` is 'number'). */
export interface CreateResult extends EditResult {
	title: string;
}

/** The 409 answer when the note changed since the page loaded. Only this one needs a reload. */
export const CONFLICT_MESSAGE = 'This recipe changed since you opened it. Reload the page to edit the new version.';

export const MAX_TITLE = 150;
export const MAX_ITEM = 2000;
export const MAX_ITEMS = 500;
export const MAX_NOTE_BYTES = 1_000_000;
export const MAX_TAGS = 50;
export const MAX_TAG = 100;

/** The message for a tag that is empty or holds a space or a comma. */
export const TAG_ERROR = 'A tag cannot be empty or hold a space or a comma.';

type Check<T> = T | string;

/** A problem with a text value. A class, so it never mixes with the text itself. */
class Bad {
	constructor(readonly message: string) {}
}

function str(v: unknown, max: number, name: string): string | Bad {
	if (typeof v !== 'string') return new Bad(`${name} must be text.`);
	if (v.length > max) return new Bad(`${name} is too long.`);
	return v;
}

function parseGroups(v: unknown, name: string): Check<ImportedGroup[]> {
	if (!Array.isArray(v) || v.length > MAX_ITEMS) return `${name} must be a list of groups.`;
	const out: ImportedGroup[] = [];
	let count = 0;
	for (const g of v) {
		if (!isRecord(g)) return `${name} must be a list of groups.`;
		const gname = g['name'];
		if (gname !== null && (typeof gname !== 'string' || gname.trim() === '' || gname.length > MAX_ITEM || /[\r\n]/.test(gname))) {
			return `A group name in ${name} is not valid.`;
		}
		const items = g['items'];
		if (!Array.isArray(items)) return `${name} must be a list of groups.`;
		const clean: string[] = [];
		for (const item of items) {
			// One item is one line of the note: a line break would write extra lines.
			if (typeof item !== 'string' || /[\r\n]/.test(item) || item.length > MAX_ITEM) return `An item in ${name} is not valid.`;
			if (item.trim() === '') continue;
			clean.push(item.trim());
			if (++count > MAX_ITEMS) return `${name} has too many items.`;
		}
		const level = g['headingLevel'];
		if (level !== undefined && !(Number.isInteger(level) && (level as number) >= 1 && (level as number) <= 6)) return `A group in ${name} is not valid.`;
		out.push({ name: gname === null ? null : (gname as string).trim(), items: clean, ...(level !== undefined ? { headingLevel: level as number } : {}) });
	}
	return out;
}

/** "" or an http(s) URL without spaces: it goes into the frontmatter as a plain value. */
function webUrl(v: unknown, name: string): string | Bad {
	const text = str(v ?? '', 2000, name);
	if (text instanceof Bad) return text;
	const t = text.trim();
	if (t === '') return '';
	if (!/^https?:\/\/[^\s]+$/i.test(t)) return new Bad(`${name} must be an http or https address.`);
	return t;
}

function nutrientValue(v: unknown): number | null | Bad {
	if (v === null || v === undefined) return null;
	if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 100_000) return new Bad('A nutrition value is not valid.');
	return v;
}

/** A list of at most MAX_TAGS tags, each normalised; an error text for a bad list. */
function parseTags(v: unknown): Check<string[]> {
	if (!Array.isArray(v) || v.length > MAX_TAGS) return 'The tags must be a list of at most 50 tags.';
	const out: string[] = [];
	for (const item of v) {
		if (typeof item !== 'string' || item.length > MAX_TAG) return 'A tag is not valid.';
		const tag = normaliseTag(item);
		if (tag === null) return TAG_ERROR;
		out.push(tag);
	}
	return out;
}

function parseStyle(v: unknown): Check<SectionStyle> {
	if (!isRecord(v) || !['-', '*', '+'].includes(v['bullet'] as string) || typeof v['ordered'] !== 'boolean') return 'The list style is not valid.';
	return { bullet: v['bullet'] as string, ordered: v['ordered'] };
}

function parseSection(v: unknown): Check<SectionEdit> {
	if (!isRecord(v)) return 'A section edit must be an object.';
	const kind = v['kind'];
	if (kind !== 'ingredients' && kind !== 'steps' && kind !== 'notes') return 'Unknown section.';
	const snapshot = v['snapshot'];
	if (snapshot !== null && (typeof snapshot !== 'string' || snapshot.length > MAX_NOTE_BYTES)) return 'The section snapshot is not valid.';
	const style = parseStyle(v['style']);
	if (typeof style === 'string') return style;
	if (kind === 'notes') {
		const text = str(v['notesText'], MAX_NOTE_BYTES, 'The notes');
		if (text instanceof Bad) return text.message;
		return { kind, snapshot, style, notesText: text.replace(/\r\n?/g, '\n') };
	}
	const groups = parseGroups(v['groups'], kind);
	if (typeof groups === 'string') return groups;
	return { kind, snapshot, style, groups };
}

const FIELD_NAMES = ['image', 'prepTime', 'cookTime', 'totalTime', 'servings'] as const;
const NUTRITION_KEYS = ['caloriesProperty', 'proteinProperty', 'fatProperty', 'carbsProperty'];

function parseFields(v: unknown): Check<FieldEdits> {
	if (!isRecord(v)) return 'The fields must be an object.';
	const out: FieldEdits = {};
	for (const key of FIELD_NAMES) {
		const value = v[key];
		if (value === undefined) continue;
		if (typeof value !== 'string' || value.length > 500 || /[\r\n]/.test(value)) return `The ${key} value is not valid.`;
		if (key === 'prepTime' || key === 'cookTime' || key === 'totalTime') {
			// The frontmatter holds minutes: the recipe page reads "1h30" as 1.
			const minutes = minutesFromText(value);
			if (minutes === undefined) return TIME_ERRORS[key];
			out[key] = minutes === null ? '' : String(minutes);
			continue;
		}
		out[key] = value;
	}
	const n = v['nutrition'];
	if (n !== undefined) {
		if (!isRecord(n)) return 'The nutrition values are not valid.';
		const nutrition: Record<string, string> = {};
		for (const [key, value] of Object.entries(n)) {
			if (!NUTRITION_KEYS.includes(key)) return 'Unknown nutrition field.';
			if (typeof value !== 'string' || value.length > 20) return 'The nutrition values are not valid.';
			const t = value.trim();
			if (t !== '' && !Number.isFinite(Number(t))) return 'A nutrition value must be a number.';
			nutrition[key] = value;
		}
		out.nutrition = nutrition;
	}
	if (v['tags'] !== undefined) {
		const tags = parseTags(v['tags']);
		if (typeof tags === 'string') return tags;
		out.tags = tags;
	}
	return out;
}

function parseRename(v: unknown): string | null | Bad {
	if (v === null || v === undefined) return null;
	if (typeof v !== 'string' || v.trim() === '' || v.length > MAX_TITLE || /[\r\n]/.test(v)) return new Bad('The new title is not valid.');
	return v.trim();
}

export function parseEditOp(body: unknown): Check<EditOp> {
	if (!isRecord(body)) return 'The body must be an object.';
	const renameTo = parseRename(body['renameTo']);
	if (renameTo instanceof Bad) return renameTo.message;
	const links = body['updateLinks'];
	if (links !== undefined && typeof links !== 'boolean') return 'updateLinks must be true or false.';
	const updateLinks = links === true && renameTo !== null ? { updateLinks: true } : {};
	if (body['op'] === 'save') {
		const raw = body['sections'];
		if (!Array.isArray(raw) || raw.length > 3) return 'The sections must be a list.';
		const sections: SectionEdit[] = [];
		for (const s of raw) {
			const sec = parseSection(s);
			if (typeof sec === 'string') return sec;
			if (sections.some((x) => x.kind === sec.kind)) return 'A section appears twice.';
			sections.push(sec);
		}
		const fields = parseFields(body['fields'] ?? {});
		if (typeof fields === 'string') return fields;
		return { op: 'save', sections, fields, renameTo, ...updateLinks };
	}
	if (body['op'] === 'markdown') {
		const base = body['base'];
		if (typeof base !== 'string' || !/^[0-9a-f]{64}$/.test(base)) return 'The base is not valid.';
		const text = body['text'];
		if (typeof text !== 'string' || text.length > MAX_NOTE_BYTES) return 'The note text is not valid.';
		return { op: 'markdown', base, text: text.replace(/\r\n?/g, '\n'), renameTo, ...updateLinks };
	}
	if (body['op'] === 'delete') {
		const base = body['base'];
		if (typeof base !== 'string' || !/^[0-9a-f]{64}$/.test(base)) return 'The base is not valid.';
		if (renameTo !== null) return 'A delete takes no new name.';
		return { op: 'delete', base, renameTo: null };
	}
	return 'Unknown operation.';
}

export function parseCreateRequest(body: unknown): Check<CreateRequest> {
	if (!isRecord(body)) return 'The body must be an object.';
	const title = body['title'];
	if (typeof title !== 'string' || title.trim() === '' || title.length > MAX_TITLE || /[\r\n]/.test(title)) return 'The recipe needs a title.';
	const folder = str(body['folder'] ?? '', 300, 'The folder');
	if (folder instanceof Bad) return folder.message;
	if (typeof body['recipeMd'] !== 'boolean') return 'The format is not valid.';
	const texts: Record<string, string> = {};
	for (const [key, max] of [['description', 20_000], ['servings', 50], ['prepTime', 50], ['cookTime', 50], ['totalTime', 50], ['notes', 100_000]] as const) {
		const v = str(body[key] ?? '', max, `The ${key} value`);
		if (v instanceof Bad) return v.message;
		if (key !== 'description' && key !== 'notes' && /[\r\n]/.test(v)) return `The ${key} value is not valid.`;
		texts[key] = v.replace(/\r\n?/g, '\n').trim();
		if ((key === 'prepTime' || key === 'cookTime' || key === 'totalTime') && minutesFromText(texts[key]) === undefined) {
			return TIME_ERRORS[key];
		}
	}
	const ingredients = parseGroups(body['ingredients'] ?? [], 'ingredients');
	if (typeof ingredients === 'string') return ingredients;
	const steps = parseGroups(body['steps'] ?? [], 'steps');
	if (typeof steps === 'string') return steps;
	const sourceUrl = webUrl(body['sourceUrl'], 'The source');
	if (sourceUrl instanceof Bad) return sourceUrl.message;
	const rawImage = body['image'];
	const image = typeof rawImage === 'string' && UPLOAD_PATH.test(rawImage) ? rawImage : webUrl(rawImage, 'The image');
	if (image instanceof Bad) return image.message;
	const tags = parseTags(body['tags'] ?? []);
	if (typeof tags === 'string') return tags;
	const ifTaken = body['ifTaken'] ?? 'refuse';
	if (ifTaken !== 'refuse' && ifTaken !== 'number') return 'The name option is not valid.';
	const nutrition: Record<string, number | null> = {};
	for (const key of ['calories', 'protein', 'fat', 'carbs'] as const) {
		const n = nutrientValue(body[key]);
		if (n instanceof Bad) return n.message;
		nutrition[key] = n;
	}
	return {
		title: title.trim(),
		folder: folder.trim().replace(/^\/+|\/+$/g, ''),
		recipeMd: body['recipeMd'],
		description: texts['description']!,
		servings: texts['servings']!,
		prepTime: texts['prepTime']!,
		cookTime: texts['cookTime']!,
		totalTime: texts['totalTime']!,
		ingredients,
		steps,
		notes: texts['notes']!,
		sourceUrl,
		image,
		calories: nutrition['calories'] ?? null,
		protein: nutrition['protein'] ?? null,
		fat: nutrition['fat'] ?? null,
		carbs: nutrition['carbs'] ?? null,
		tags,
		ifTaken
	};
}
