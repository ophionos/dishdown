/**
 * Nutrition estimates (#44): the ops of `POST /api/nutrition` and their
 * answers, shared by the server and the client. Types and one pure validator;
 * safe to import from client code (core is imported for types only).
 *
 * An estimate is never written to a note: the edit form fills its fields with
 * the values, and the normal save writes them. The ops that write change only
 * `<data>/nutrition/mapping.json` (confirmed matches and gram weights) and the
 * source order setting.
 */
import type { EstimateLine, NutrientKey, NutrientValues, NutritionFood } from '@dishdown/core';

export type { NutrientKey, NutrientValues, NutritionFood };

/** A table id: the file name `<id>.json` in `<data>/nutrition/`. */
export const SOURCE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const MAX_KEY = 200;
export const MAX_QUERY = 200;
export const MAX_UNIT = 40;
export const MAX_GRAMS = 10_000;
/** Candidates per enabled source for a line with no match. */
export const PROPOSALS_PER_SOURCE = 5;
export const SEARCH_LIMIT = 20;

export type NutritionOp =
	/** The estimate of the note's ingredient lines, recipe references expanded. Writes nothing. */
	| { op: 'estimate'; path: string }
	/** Up to 20 foods of one source whose names match the query. */
	| { op: 'search'; source: string; query: string }
	/** Confirms a food for the key in that source (one per key and source), in place of the foods of the enabled sources before it. */
	| { op: 'map'; key: string; source: string; id: string }
	| { op: 'unmap'; key: string; source: string }
	/** Grams per piece (`unit` ""), per that unit, or per ml (`unit` "ml"). `grams` null removes it. */
	| { op: 'weight'; key: string; unit: string; grams: number | null }
	/** The enabled sources, in the order an estimate tries them. */
	| { op: 'sources'; order: string[] };

/** A table's name and the line to show wherever its data is shown. */
export interface NutritionSourceRef {
	id: string;
	title: string;
	version: string;
	attribution: string;
}

/** A candidate food: not counted until the user confirms it (`map`). */
export interface NutritionProposal {
	source: string;
	food: NutritionFood;
}

export interface NutritionAnswerLine extends EstimateLine {
	/** The parsed unit, lower case ("" for pieces): the `unit` of a `weight` op. */
	unit: string;
	/** True when the unit is a volume, so a density (g per ml) also gives grams. */
	volume: boolean;
	/** For a `noMatch` line: up to 5 candidates per enabled source. Empty otherwise. */
	proposals: NutritionProposal[];
}

export interface NutritionAnswer {
	/** The note's servings, or null: then the page shows the total. */
	servings: number | null;
	total: NutrientValues;
	perServing: NutrientValues | null;
	/** Nutrients that at least one counted line does not have. */
	incomplete: NutrientKey[];
	lines: NutritionAnswerLine[];
	/** The sources of the counted lines, with their attribution. */
	sources: NutritionSourceRef[];
	/** The enabled sources in order (for the search's source select), with their attribution. */
	enabled: NutritionSourceRef[];
	/** mapping.json is not valid: the estimate used no matches and no user weights. */
	mappingInvalid: boolean;
}

export interface NutritionSearchAnswer {
	candidates: NutritionFood[];
}

/** A source on /settings. */
export interface NutritionSourceView extends NutritionSourceRef {
	foods: number;
	/** `shipped` with the app, or `data`: a file in `<data>/nutrition/`. */
	origin: 'shipped' | 'data';
	enabled: boolean;
}

/** Why a file in `<data>/nutrition/` was not loaded. `detail` is technical, not translated. */
export type NutritionInvalidReason = 'notJson' | 'badShape' | 'tooLarge' | 'unreadable';

export interface NutritionInvalidFile {
	file: string;
	reason: NutritionInvalidReason;
	detail: string;
}

/** /settings: the enabled sources in order, then the others; and the files that were not loaded. */
export interface NutritionSourcesData {
	sources: NutritionSourceView[];
	invalid: NutritionInvalidFile[];
	/** mapping.json is not valid: matches and weights cannot be changed until it is fixed. */
	mappingInvalid: boolean;
}

const MAX_PATH = 1000;
const MAX_FOOD_ID = 100;
const MAX_SOURCES = 50;

function oneLine(v: unknown, max: number): v is string {
	return typeof v === 'string' && v.trim().length > 0 && v.length <= max && !/[\r\n]/.test(v);
}

function sourceId(v: unknown): v is string {
	return typeof v === 'string' && SOURCE_ID.test(v);
}

/** A NutritionOp from untrusted JSON, or an error message. */
export function parseNutritionOp(input: unknown): NutritionOp | string {
	if (typeof input !== 'object' || input === null || Array.isArray(input)) return 'The body must be a JSON object.';
	const o = input as Record<string, unknown>;
	switch (o.op) {
		case 'estimate':
			if (!oneLine(o.path, MAX_PATH)) return '"path" must be a recipe path.';
			return { op: 'estimate', path: o.path };
		case 'search':
			if (!sourceId(o.source)) return '"source" must be a source id.';
			if (!oneLine(o.query, MAX_QUERY)) return `"query" must be 1 to ${MAX_QUERY} characters on one line.`;
			return { op: 'search', source: o.source, query: o.query.trim() };
		case 'map':
			if (!oneLine(o.key, MAX_KEY)) return `"key" must be 1 to ${MAX_KEY} characters on one line.`;
			if (!sourceId(o.source)) return '"source" must be a source id.';
			if (!oneLine(o.id, MAX_FOOD_ID)) return '"id" must be a food id.';
			return { op: 'map', key: o.key, source: o.source, id: o.id };
		case 'unmap':
			if (!oneLine(o.key, MAX_KEY)) return `"key" must be 1 to ${MAX_KEY} characters on one line.`;
			if (!sourceId(o.source)) return '"source" must be a source id.';
			return { op: 'unmap', key: o.key, source: o.source };
		case 'weight': {
			if (!oneLine(o.key, MAX_KEY)) return `"key" must be 1 to ${MAX_KEY} characters on one line.`;
			if (typeof o.unit !== 'string' || o.unit.length > MAX_UNIT || /[\r\n]/.test(o.unit)) return `"unit" must be at most ${MAX_UNIT} characters on one line.`;
			const g = o.grams;
			if (g !== null && (typeof g !== 'number' || !Number.isFinite(g) || g <= 0 || g > MAX_GRAMS)) {
				return `"grams" must be more than 0 and at most ${MAX_GRAMS}, or null.`;
			}
			return { op: 'weight', key: o.key, unit: o.unit.trim().toLowerCase(), grams: g };
		}
		case 'sources': {
			const order = o.order;
			if (!Array.isArray(order) || order.length > MAX_SOURCES || !order.every(sourceId)) return '"order" must be a list of source ids.';
			if (new Set(order).size !== order.length) return '"order" must not repeat a source.';
			return { op: 'sources', order: [...order] };
		}
		default:
			return 'Unknown operation.';
	}
}
