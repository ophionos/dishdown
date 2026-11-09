/**
 * The shopping list's data and operations, shared by the server and the
 * client. Types and one pure validator; safe to import from client code.
 *
 * Every operation is idempotent where it can be: `check` sets a state, it
 * never toggles, so a repeated request (a retry, or the offline queue of
 * §11 step 4b) does no harm. `add` is the exception: each call adds a row.
 */
import type { GroceryItem } from '@dishdown/core';

export type { GroceryItem };

/** A recipe that has rows on the list. */
export interface ListRecipe {
	path: string;
	/** The current title from the index, else the title when it was added. */
	title: string;
	/** Null when the recipe is no longer in the index. */
	slug: string | null;
	/** The reader's scale it was added at (without the note's multiplier). */
	scale: number;
	/** Keys of its rows. */
	keys: string[];
}

/** The planned meals that have rows on the list ("Add days to list"). */
export interface ListPlanSummary {
	meals: number;
	/** First and last date among them, or null when there are none. */
	from: string | null;
	to: string | null;
}

export interface GroceryListData {
	locale: string;
	/** Consolidated, in the locale's category order. */
	items: GroceryItem[];
	/** Recipes added from a recipe page. Planned meals are in `plan`. */
	recipes: ListRecipe[];
	plan: ListPlanSummary;
	/** Increases on every change while the server runs. */
	revision: number;
}

export type ListOp =
	| { op: 'check'; key: string; checked: boolean }
	| { op: 'checkAll'; checked: boolean }
	| { op: 'add'; text: string }
	| { op: 'remove'; key: string }
	| { op: 'removeChecked' }
	| { op: 'clear' }
	/** Replaces every row of the recipe with the selected keys at this scale. No keys removes it. */
	| { op: 'setRecipe'; slug: string; scale: number; keys: string[] }
	| { op: 'removeRecipe'; path: string }
	/** Removes the rows of every planned meal. The plan itself stays. */
	| { op: 'removePlan' };

const MAX_TEXT = 500;
const MAX_KEYS = 500;

function isString(v: unknown, max = MAX_TEXT): v is string {
	return typeof v === 'string' && v.length > 0 && v.length <= max;
}

/** A ListOp from untrusted JSON, or an error message. */
export function parseListOp(input: unknown): ListOp | string {
	if (typeof input !== 'object' || input === null) return 'The body must be a JSON object.';
	const o = input as Record<string, unknown>;
	switch (o.op) {
		case 'check':
			if (!isString(o.key)) return '"key" must be a non-empty string.';
			if (typeof o.checked !== 'boolean') return '"checked" must be true or false.';
			return { op: 'check', key: o.key, checked: o.checked };
		case 'checkAll':
			if (typeof o.checked !== 'boolean') return '"checked" must be true or false.';
			return { op: 'checkAll', checked: o.checked };
		case 'add': {
			const text = typeof o.text === 'string' ? o.text.trim() : '';
			if (!isString(text)) return `"text" must be 1 to ${MAX_TEXT} characters.`;
			return { op: 'add', text };
		}
		case 'remove':
			if (!isString(o.key)) return '"key" must be a non-empty string.';
			return { op: 'remove', key: o.key };
		case 'removeChecked':
			return { op: 'removeChecked' };
		case 'clear':
			return { op: 'clear' };
		case 'removePlan':
			return { op: 'removePlan' };
		case 'setRecipe': {
			if (!isString(o.slug)) return '"slug" must be a non-empty string.';
			if (typeof o.scale !== 'number' || !Number.isFinite(o.scale) || o.scale <= 0 || o.scale > 100) {
				return '"scale" must be a number above 0 and at most 100.';
			}
			if (!Array.isArray(o.keys) || o.keys.length > MAX_KEYS || !o.keys.every((k) => isString(k))) {
				return '"keys" must be an array of non-empty strings.';
			}
			return { op: 'setRecipe', slug: o.slug, scale: o.scale, keys: [...new Set(o.keys as string[])] };
		}
		case 'removeRecipe':
			if (!isString(o.path, 1000)) return '"path" must be a non-empty string.';
			return { op: 'removeRecipe', path: o.path };
		default:
			return `Unknown "op": ${JSON.stringify(o.op)}.`;
	}
}
