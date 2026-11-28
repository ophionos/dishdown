/**
 * The meal suggester's answer and query (DESIGN.md §11 step 6b), shared by the
 * server and the client. Types and one pure validator; safe to import from
 * client code.
 */
import {
	isPlanDate,
	SCORING_DIRECTIONS,
	type FieldFilter,
	type FieldType,
	type InfoFact,
	type ScoringDirection,
	type ScoringRule,
	type TimeWindow
} from '@dishdown/core';

export interface SuggestModeOption {
	id: string;
	name: string;
	isDefault: boolean;
}

export interface SuggestionView {
	slug: string;
	title: string;
	/** Total time in minutes, or null when the note has none. */
	totalTime: number | null;
	/** The mode's scoring fields and the prep and cook times, as data: the page phrases them. */
	facts: InfoFact[];
}

export interface SuggestData {
	modes: SuggestModeOption[];
	/** The mode used, or null when there are no modes. */
	modeId: string | null;
	/** The slot's window, or null when the query names no slot or the slot has none. */
	window: TimeWindow | null;
	/** Recipes left out because their total time is longer than the window. */
	hiddenByWindow: number;
	results: SuggestionView[];
}

export interface SuggestQuery {
	/** A plan slot: both set, or both null. */
	date: string | null;
	mealTypeId: number | null;
	/** Null: the active mode (the default, else the first). */
	modeId: string | null;
	limit: number;
}

export const SUGGEST_DEFAULT_LIMIT = 5;
export const SUGGEST_MAX_LIMIT = 50;

/** A SuggestQuery from the URL, or an error message. */
export function parseSuggestQuery(params: URLSearchParams): SuggestQuery | string {
	const date = params.get('date');
	const type = params.get('mealTypeId');
	if ((date === null) !== (type === null)) return 'Give both "date" and "mealTypeId", or neither.';
	if (date !== null && !isPlanDate(date)) return '"date" must be YYYY-MM-DD.';
	let mealTypeId: number | null = null;
	if (type !== null) {
		mealTypeId = Number(type);
		if (!Number.isSafeInteger(mealTypeId) || mealTypeId <= 0) return '"mealTypeId" must be an id.';
	}
	const mode = params.get('mode');
	if (mode !== null && (mode.length === 0 || mode.length > 100)) return '"mode" must be a mode id.';
	const limitText = params.get('limit');
	const limit = limitText === null ? SUGGEST_DEFAULT_LIMIT : Number(limitText);
	if (!Number.isSafeInteger(limit) || limit < 1 || limit > SUGGEST_MAX_LIMIT) {
		return `"limit" must be a whole number from 1 to ${SUGGEST_MAX_LIMIT}.`;
	}
	return { date, mealTypeId, modeId: mode, limit };
}

// --- Mode editor (/settings) ---

export interface ModeView {
	id: string;
	name: string;
	isBuiltin: boolean;
	isDefault: boolean;
	filters: FieldFilter[];
	rules: ScoringRule[];
}

/** A frontmatter field the editor offers, with its inferred type and seen values. */
export interface ModeField {
	key: string;
	type: FieldType;
	values: string[];
}

export interface ModesData {
	modes: ModeView[];
	fields: ModeField[];
	/** Tag names without "#". */
	tags: string[];
}

export type ModeOp =
	| { op: 'createMode'; name: string }
	| { op: 'updateMode'; id: string; name: string; isDefault: boolean; filters: FieldFilter[]; rules: ScoringRule[] }
	| { op: 'moveMode'; id: string; offset: -1 | 1 }
	/** Built-in modes cannot be deleted. */
	| { op: 'deleteMode'; id: string }
	/** Built-in modes only: back to the shipped filters, rules and name. */
	| { op: 'resetMode'; id: string };

export const MAX_MODE_NAME = 60;
export const MAX_FILTERS = 20;
export const MAX_RULES = 10;
const MAX_FIELD = 100;
const MAX_TEXT = 200;
const MAX_DAYS = 36_500;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function modeName(v: unknown): string | null {
	if (typeof v !== 'string') return null;
	const t = v.trim();
	return t.length > 0 && t.length <= MAX_MODE_NAME ? t : null;
}

function modeId(v: unknown): v is string {
	return typeof v === 'string' && v.length > 0 && v.length <= 100;
}

function shortText(v: unknown): v is string {
	return typeof v === 'string' && v.trim().length > 0 && v.length <= MAX_TEXT;
}

function finite(v: unknown): v is number {
	return typeof v === 'number' && Number.isFinite(v);
}

function isDate(v: unknown): v is string {
	return typeof v === 'string' && DATE.test(v) && !Number.isNaN(Date.parse(v));
}

/** One filter from untrusted JSON, or an error message. */
export function parseFilter(input: unknown): FieldFilter | string {
	if (typeof input !== 'object' || input === null) return 'A filter must be an object.';
	const f = input as Record<string, unknown>;
	if (typeof f.field !== 'string' || f.field.trim() === '' || f.field.length > MAX_FIELD) {
		return `A filter needs a field of 1 to ${MAX_FIELD} characters.`;
	}
	const field = f.field.trim();
	const isTag = field.startsWith('#');
	if (isTag && field.length < 2) return 'A tag filter needs a tag name.';
	const operator = f.operator;
	const value = f.value;
	const bad = (what: string) => `The filter on "${field}" (${String(operator)}) needs ${what}.`;
	if (isTag !== (operator === 'has' || operator === 'not-has')) {
		return `"${field}": tags take "has" or "not-has", and other fields take neither.`;
	}
	switch (operator) {
		case 'has':
		case 'not-has':
		case 'is-true':
		case 'is-false':
			return { field, operator, value: null };
		case 'eq':
			if (!(shortText(value) || finite(value) || typeof value === 'boolean')) return bad('a value');
			return { field, operator, value: typeof value === 'string' ? value.trim() : value };
		case 'contains':
			if (!shortText(value)) return bad('some text');
			return { field, operator, value: value.trim() };
		case 'gt':
		case 'lt':
			if (!finite(value)) return bad('a number');
			return { field, operator, value };
		case 'between': {
			if (!Array.isArray(value) || value.length !== 2) return bad('two values');
			const [lo, hi] = value as [unknown, unknown];
			if (!((finite(lo) && finite(hi)) || (isDate(lo) && isDate(hi)))) return bad('two numbers or two dates');
			return { field, operator, value: [lo, hi] };
		}
		case 'before':
		case 'after':
			if (!isDate(value)) return bad('a date (YYYY-MM-DD)');
			return { field, operator, value };
		case 'within-last':
		case 'not-within-last':
			if (!(finite(value) && Number.isInteger(value) && value >= 0 && value <= MAX_DAYS)) return bad('a number of days');
			return { field, operator, value };
		case 'one-of': {
			if (!Array.isArray(value) || value.length === 0 || value.length > 50 || !value.every(shortText)) {
				return bad('1 to 50 values');
			}
			return { field, operator, value: (value as string[]).map((v) => v.trim()) };
		}
		default:
			return `Unknown filter operator: ${JSON.stringify(operator)}.`;
	}
}

/** One scoring rule from untrusted JSON, or an error message. */
export function parseRule(input: unknown): ScoringRule | string {
	if (typeof input !== 'object' || input === null) return 'A rule must be an object.';
	const r = input as Record<string, unknown>;
	if (typeof r.field !== 'string' || r.field.trim() === '' || r.field.length > MAX_FIELD || r.field.trim().startsWith('#')) {
		return `A rule needs a property of 1 to ${MAX_FIELD} characters (not a tag).`;
	}
	if (!SCORING_DIRECTIONS.includes(r.direction as ScoringDirection)) return `Unknown rule direction: ${JSON.stringify(r.direction)}.`;
	return { field: r.field.trim(), direction: r.direction as ScoringDirection };
}

/** A ModeOp from untrusted JSON, or an error message. */
export function parseModeOp(input: unknown): ModeOp | string {
	if (typeof input !== 'object' || input === null) return 'The body must be a JSON object.';
	const o = input as Record<string, unknown>;
	switch (o.op) {
		case 'createMode': {
			const name = modeName(o.name);
			if (name === null) return `"name" must be 1 to ${MAX_MODE_NAME} characters.`;
			return { op: 'createMode', name };
		}
		case 'updateMode': {
			if (!modeId(o.id)) return '"id" must be a mode id.';
			const name = modeName(o.name);
			if (name === null) return `"name" must be 1 to ${MAX_MODE_NAME} characters.`;
			if (typeof o.isDefault !== 'boolean') return '"isDefault" must be true or false.';
			if (!Array.isArray(o.filters) || o.filters.length > MAX_FILTERS) return `"filters" must be a list of at most ${MAX_FILTERS}.`;
			if (!Array.isArray(o.rules) || o.rules.length > MAX_RULES) return `"rules" must be a list of at most ${MAX_RULES}.`;
			const filters: FieldFilter[] = [];
			for (const f of o.filters) {
				const parsed = parseFilter(f);
				if (typeof parsed === 'string') return parsed;
				filters.push(parsed);
			}
			const rules: ScoringRule[] = [];
			for (const r of o.rules) {
				const parsed = parseRule(r);
				if (typeof parsed === 'string') return parsed;
				rules.push(parsed);
			}
			return { op: 'updateMode', id: o.id, name, isDefault: o.isDefault, filters, rules };
		}
		case 'moveMode':
			if (!modeId(o.id)) return '"id" must be a mode id.';
			if (o.offset !== -1 && o.offset !== 1) return '"offset" must be -1 or 1.';
			return { op: 'moveMode', id: o.id, offset: o.offset };
		case 'deleteMode':
		case 'resetMode':
			if (!modeId(o.id)) return '"id" must be a mode id.';
			return { op: o.op, id: o.id };
		default:
			return `Unknown "op": ${JSON.stringify(o.op)}.`;
	}
}
