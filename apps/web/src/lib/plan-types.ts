/**
 * The meal plan's data and operations, shared by the
 * server and the client. Types and one pure validator; safe to import from
 * client code.
 */
import { addDays, isPlanDate, makeTimeWindow, mondayOf, todayPlanDate, type SavedNutrition, type TimeWindow } from '@dishdown/core';
import { isScaleInRange, SCALE_RANGE_MESSAGE } from '#lib/scale-range.ts';
import { parseRequestId, REQUEST_ID_MESSAGE } from '#lib/request-id.ts';

export type { TimeWindow };

export interface PlanMealType {
	id: number;
	name: string;
	/** True when Redom leftovers may be placed in this meal type. */
	takesLeftovers: boolean;
	/** The window of every day that has none of its own (#64); always a home window. */
	defaultWindow: TimeWindow | null;
}

export interface PlanRecipeRef {
	path: string;
	/** The current title from the index, else the title when it was planned. */
	title: string;
	/** Null when the recipe is no longer in the index. */
	slug: string | null;
	/** Total time in minutes, or null when the note has none. */
	totalTime: number | null;
	servings: number | null;
	/** The note's multiplier (1 when it has none): the note makes `servings × multiplier`. */
	multiplier: number;
	/** The values saved in the note (per serving), or null when the recipe is not in the index. */
	nutrition: SavedNutrition | null;
}

export interface PlanEntryView {
	id: number;
	/** Null: in the unscheduled queue. */
	date: string | null;
	mealTypeId: number | null;
	/** Null for a custom meal that has only a label. */
	recipe: PlanRecipeRef | null;
	label: string | null;
	/** The reader's scale, without the note's multiplier. */
	scale: number;
	/** Redom: extra portions for leftovers, or null. */
	redomPortions: number | null;
	/** Set on a leftovers entry: the Redom meal it comes from. */
	leftoversOf: { id: number; date: string | null; title: string } | null;
	/** True when the meal has rows on the shopping list. */
	onList: boolean;
}

export interface PlanWindowView {
	mealTypeId: number;
	window: TimeWindow;
	/** Set when the day has no window of its own and this is the meal type's default (#64). */
	inherited?: true;
}

export interface PlanDay {
	date: string;
	windows: PlanWindowView[];
	entries: PlanEntryView[];
}

export interface PlanData {
	locale: string;
	/** The Monday and the Sunday of the week shown. */
	from: string;
	to: string;
	mealTypes: PlanMealType[];
	days: PlanDay[];
	queue: PlanEntryView[];
	revision: number;
}

/** A recipe as the "Add a meal" picker needs it. */
export interface PlanRecipeOption {
	slug: string;
	title: string;
	totalTime: number | null;
}

export type PlanOp =
	/** A recipe (slug) or a custom meal (label). A null date puts it in the queue. */
	| {
			op: 'addEntry';
			date: string | null;
			mealTypeId: number | null;
			slug: string | null;
			label: string | null;
			scale: number;
			/** Applied once per id (`#lib/request-id.ts`). */
			requestId?: string;
	  }
	| { op: 'moveEntry'; id: number; date: string | null; mealTypeId: number | null }
	| { op: 'setScale'; id: number; scale: number }
	| { op: 'removeEntry'; id: number }
	/** Extra portions for leftovers; null ends the Redom and removes the leftovers entry. */
	| { op: 'setRedom'; id: number; portions: number | null }
	/** A null window removes it. */
	| { op: 'setWindow'; date: string; mealTypeId: number; window: TimeWindow | null }
	| { op: 'setWindows'; mealTypeId: number; dates: string[]; window: TimeWindow | null }
	/** Puts every planned recipe meal from `from` to `to` on the shopping list. */
	| { op: 'addToList'; from: string; to: string }
	/** Copies the meals of the week of Monday `from` into the week of Monday `to` (#111). */
	| { op: 'copyWeek'; from: string; to: string; requestId?: string }
	| { op: 'addMealType'; name: string; requestId?: string }
	| { op: 'renameMealType'; id: number; name: string }
	| { op: 'moveMealType'; id: number; offset: -1 | 1 }
	| { op: 'removeMealType'; id: number }
	/** A meal type's default window (#64): a home window, or null for none. */
	| { op: 'setMealTypeWindow'; id: number; window: TimeWindow | null }
	| { op: 'setTakesLeftovers'; id: number; takesLeftovers: boolean };

/** A planned meal that "Add to list" left out, because its recipe note is missing. */
export interface PlanSkippedMeal {
	date: string;
	title: string;
}

/** What POST /api/plan answers: the week, and for `addToList` the meals it skipped. */
export type PlanAnswer = PlanData & { skipped?: PlanSkippedMeal[] };

/**
 * The Monday of the week to show: from `?week=` (any day of that week), else
 * this week. "Today" is the server's time zone (set TZ in Docker).
 */
export function weekParam(value: string | null, today: string = todayPlanDate()): string {
	if (value !== null && isPlanDate(value)) {
		// The whole week must hold valid plan dates: the Monday of 1900-01-01
		// and the Sunday of 2199-12-31 lie outside the range.
		const monday = mondayOf(value);
		if (isPlanDate(monday) && isPlanDate(addDays(monday, 6))) return monday;
	}
	return mondayOf(today);
}

const MAX_NAME = 60;
export const MAX_LABEL = 200;
/** "Add days to list" covers at most this many days. */
export const MAX_LIST_RANGE_DAYS = 31;

function isId(v: unknown): v is number {
	return typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
}

function text(v: unknown, max: number): string | null {
	if (typeof v !== 'string') return null;
	const t = v.trim();
	return t.length > 0 && t.length <= max ? t : null;
}

function dateOrNull(v: unknown): string | null | undefined {
	if (v === null) return null;
	return typeof v === 'string' && isPlanDate(v) ? v : undefined;
}

function idOrNull(v: unknown): number | null | undefined {
	if (v === null) return null;
	return isId(v) ? v : undefined;
}

function parseWindow(v: unknown): TimeWindow | null | undefined {
	if (v === null) return null;
	if (typeof v !== 'object' || v === null) return undefined;
	const w = v as Record<string, unknown>;
	if (w.kind === 'away') return { kind: 'away' };
	if (w.kind === 'home' && typeof w.start === 'number' && typeof w.end === 'number') {
		return makeTimeWindow(w.start, w.end) ?? undefined;
	}
	return undefined;
}

/** A PlanOp from untrusted JSON, or an error message. */
export function parsePlanOp(input: unknown): PlanOp | string {
	if (typeof input !== 'object' || input === null) return 'The body must be a JSON object.';
	const o = input as Record<string, unknown>;
	switch (o.op) {
		case 'addEntry': {
			const date = dateOrNull(o.date ?? null);
			if (date === undefined) return '"date" must be YYYY-MM-DD or null.';
			const mealTypeId = idOrNull(o.mealTypeId ?? null);
			if (mealTypeId === undefined) return '"mealTypeId" must be an id or null.';
			const slug = o.slug === undefined || o.slug === null ? null : text(o.slug, 500);
			const label = o.label === undefined || o.label === null ? null : text(o.label, MAX_LABEL);
			if (slug === null && label === null) return `Give a recipe ("slug") or a label of 1 to ${MAX_LABEL} characters.`;
			const scale = o.scale ?? 1;
			if (!isScaleInRange(scale)) return SCALE_RANGE_MESSAGE;
			const requestId = parseRequestId(o.requestId);
			if (requestId === false) return REQUEST_ID_MESSAGE;
			const op: PlanOp = { op: 'addEntry', date, mealTypeId, slug, label: slug === null ? label : null, scale };
			if (requestId !== undefined) op.requestId = requestId;
			return op;
		}
		case 'moveEntry': {
			if (!isId(o.id)) return '"id" must be an id.';
			const date = dateOrNull(o.date);
			if (date === undefined) return '"date" must be YYYY-MM-DD or null.';
			const mealTypeId = idOrNull(o.mealTypeId);
			if (mealTypeId === undefined) return '"mealTypeId" must be an id or null.';
			return { op: 'moveEntry', id: o.id, date, mealTypeId };
		}
		case 'setScale':
			if (!isId(o.id)) return '"id" must be an id.';
			if (!isScaleInRange(o.scale)) return SCALE_RANGE_MESSAGE;
			return { op: 'setScale', id: o.id, scale: o.scale };
		case 'removeEntry':
			if (!isId(o.id)) return '"id" must be an id.';
			return { op: 'removeEntry', id: o.id };
		case 'setRedom': {
			if (!isId(o.id)) return '"id" must be an id.';
			const p = o.portions;
			if (p !== null && !(typeof p === 'number' && Number.isFinite(p) && p > 0 && p <= 100)) {
				return '"portions" must be a number above 0 and at most 100, or null.';
			}
			return { op: 'setRedom', id: o.id, portions: p };
		}
		case 'setWindow': {
			if (typeof o.date !== 'string' || !isPlanDate(o.date)) return '"date" must be YYYY-MM-DD.';
			if (!isId(o.mealTypeId)) return '"mealTypeId" must be an id.';
			const window = parseWindow(o.window);
			if (window === undefined) {
				return '"window" must be null, {"kind":"away"} or {"kind":"home","start":minutes,"end":minutes} with the end after the start.';
			}
			return { op: 'setWindow', date: o.date, mealTypeId: o.mealTypeId, window };
		}
		case 'setWindows': {
			if (!isId(o.mealTypeId)) return '"mealTypeId" must be an id.';
			const dates = o.dates;
			if (
				!Array.isArray(dates) ||
				dates.length < 1 ||
				dates.length > 7 ||
				!dates.every((d) => typeof d === 'string' && isPlanDate(d)) ||
				new Set(dates).size !== dates.length
			) {
				return '"dates" must be 1 to 7 different dates, each YYYY-MM-DD.';
			}
			const window = parseWindow(o.window);
			if (window === undefined) {
				return '"window" must be null, {"kind":"away"} or {"kind":"home","start":minutes,"end":minutes} with the end after the start.';
			}
			return { op: 'setWindows', mealTypeId: o.mealTypeId, dates: dates as string[], window };
		}
		case 'addToList': {
			if (typeof o.from !== 'string' || !isPlanDate(o.from)) return '"from" must be YYYY-MM-DD.';
			if (typeof o.to !== 'string' || !isPlanDate(o.to)) return '"to" must be YYYY-MM-DD.';
			if (o.to < o.from) return '"to" must not be before "from".';
			const days = (Date.parse(o.to) - Date.parse(o.from)) / 86_400_000 + 1;
			if (days > MAX_LIST_RANGE_DAYS) return `The range can cover at most ${MAX_LIST_RANGE_DAYS} days.`;
			return { op: 'addToList', from: o.from, to: o.to };
		}
		case 'copyWeek': {
			if (typeof o.from !== 'string' || !isPlanDate(o.from) || mondayOf(o.from) !== o.from) {
				return '"from" must be the Monday of a week, YYYY-MM-DD.';
			}
			if (typeof o.to !== 'string' || !isPlanDate(o.to) || mondayOf(o.to) !== o.to) {
				return '"to" must be the Monday of a week, YYYY-MM-DD.';
			}
			if (o.from === o.to) return '"to" must be another week than "from".';
			const requestId = parseRequestId(o.requestId);
			if (requestId === false) return REQUEST_ID_MESSAGE;
			return requestId === undefined ? { op: 'copyWeek', from: o.from, to: o.to } : { op: 'copyWeek', from: o.from, to: o.to, requestId };
		}
		case 'addMealType': {
			const name = text(o.name, MAX_NAME);
			if (name === null) return `"name" must be 1 to ${MAX_NAME} characters.`;
			const requestId = parseRequestId(o.requestId);
			if (requestId === false) return REQUEST_ID_MESSAGE;
			return requestId === undefined ? { op: 'addMealType', name } : { op: 'addMealType', name, requestId };
		}
		case 'renameMealType': {
			if (!isId(o.id)) return '"id" must be an id.';
			const name = text(o.name, MAX_NAME);
			if (name === null) return `"name" must be 1 to ${MAX_NAME} characters.`;
			return { op: 'renameMealType', id: o.id, name };
		}
		case 'moveMealType':
			if (!isId(o.id)) return '"id" must be an id.';
			if (o.offset !== -1 && o.offset !== 1) return '"offset" must be -1 or 1.';
			return { op: 'moveMealType', id: o.id, offset: o.offset };
		case 'removeMealType':
			if (!isId(o.id)) return '"id" must be an id.';
			return { op: 'removeMealType', id: o.id };
		case 'setMealTypeWindow': {
			if (!isId(o.id)) return '"id" must be an id.';
			const window = parseWindow(o.window);
			if (window === undefined || window?.kind === 'away') {
				return '"window" must be null or {"kind":"home","start":minutes,"end":minutes} with the end after the start.';
			}
			return { op: 'setMealTypeWindow', id: o.id, window };
		}
		case 'setTakesLeftovers':
			if (!isId(o.id)) return '"id" must be an id.';
			if (typeof o.takesLeftovers !== 'boolean') return '"takesLeftovers" must be true or false.';
			return { op: 'setTakesLeftovers', id: o.id, takesLeftovers: o.takesLeftovers };
		default:
			return `Unknown "op": ${JSON.stringify(o.op)}.`;
	}
}
