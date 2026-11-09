/**
 * The meal suggester's answer and query (DESIGN.md §11 step 6b), shared by the
 * server and the client. Types and one pure validator; safe to import from
 * client code.
 */
import { isPlanDate, type TimeWindow } from '@dishdown/core';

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
	/** The mode's scoring fields and the prep and cook times ("Never made", "Prep 10m"). */
	tokens: string[];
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
