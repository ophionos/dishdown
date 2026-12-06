/**
 * The shopping list's data and operations, shared by the server and the
 * client. Types and one pure validator; safe to import from client code.
 *
 * Every operation is idempotent where it can be: `check` sets a state, it
 * never toggles, so a repeated request (a retry, or the offline queue)
 * does no harm. `add` is the exception: each call adds a row.
 */
import type { Density, GroceryItem } from '@dishdown/core';
import { isScaleInRange, SCALE_RANGE_MESSAGE } from '#lib/scale-range.ts';
import { parseRequestId, REQUEST_ID_MESSAGE } from '#lib/request-id.ts';

export type { GroceryItem };

/** A list item with its shop (#138): a move to another shop, else its aisle's shop, else the default; null without shops. */
export type ListItem = GroceryItem & { shop: string | null };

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
	items: ListItem[];
	/** Recipes added from a recipe page. Planned meals are in `plan`. */
	recipes: ListRecipe[];
	plan: ListPlanSummary;
	/**
	 * The density of each item that has one, by `GroceryItem.key` (#130), so the
	 * device can show an amount in its own units. A copy from before this field
	 * has none: read it as `{}`.
	 */
	densities: Record<string, Density>;
	/**
	 * Recipe path -> the recipe's current slug, for every recipe path among the
	 * item sources (recipe-page and plan rows) that is in the index. A note
	 * that is gone has no entry: its name stays plain text.
	 */
	recipeSlugs: Record<string, string>;
	/**
	 * The aisles "Move to aisle" offers (#137): the locale's aisles in list
	 * order, then the household's own from aisles.md.
	 */
	aisles: string[];
	/** The household's shops (#138), the default first. Empty: the list has no shops. */
	shops: string[];
	/** The shop of each aisle of `aisles` (#138); empty without shops. */
	aisleShops: Record<string, string>;
	/** Increases on every change while the server runs. */
	revision: number;
}

export type ListOp =
	| { op: 'check'; key: string; checked: boolean }
	| { op: 'checkAll'; checked: boolean }
	/**
	 * Not idempotent: each call adds a row, once per `requestId` (`#lib/request-id.ts`).
	 * `shop` (#138, API only) also moves the item to that shop, as `setShop`.
	 */
	| { op: 'add'; text: string; requestId?: string; shop?: string }
	| { op: 'remove'; key: string }
	/** Removes the checked items; with `keys`, only those among them (#113). */
	| { op: 'removeChecked'; keys?: string[] }
	| { op: 'clear' }
	/** Replaces every row of the recipe with the selected keys at this scale. No keys removes it. */
	| { op: 'setRecipe'; slug: string; scale: number; keys: string[] }
	| { op: 'removeRecipe'; path: string }
	/** Removes the rows of every planned meal. The plan itself stays. */
	| { op: 'removePlan' }
	/** Puts back what a removal deleted. The id is from that removal's answer; the rows come from the server's own copy. */
	| { op: 'undo'; id: string }
	/** Keeps an item that pantry.md covers in its aisle (`on`), or lets the pantry cover it again. Sets a state. */
	| { op: 'buyAnyway'; key: string; on: boolean }
	/**
	 * Moves the item of `key` to another shop on this list (#138). The shop its
	 * aisle maps to removes the move. Sets a state; a key not on the list is a no-op.
	 */
	| { op: 'setShop'; key: string; shop: string }
	| PantryOp
	| AisleOp;

/**
 * Moves the item of `key` to `aisle` and remembers it for the household in
 * aisles.md (#137): the next time an item of that name (plurals folded) is on
 * the list, it goes there. The item's own dictionary aisle removes the
 * override. A file write like the pantry ops; not queued offline.
 */
export type AisleOp =
	| { op: 'setAisle'; key: string; aisle: string }
	/**
	 * "Arrange aisles" (#145): the aisles in the household's order, "Other"
	 * left out (it stays last). Rewrites the order of the sections of
	 * aisles.md and marks it arranged. With `shops` (#138), also the shop
	 * list (the default first) and the shop of each aisle (`aisleShops`).
	 */
	| { op: 'arrangeAisles'; order: string[]; shops?: string[]; aisleShops?: Record<string, string | null> };

/** The longest aisle name a client may send. */
export const MAX_AISLE_NAME = 60;

/** The shops part of an `arrangeAisles` (#138). */
export interface ArrangeShops {
	shops: string[];
	aisleShops: Record<string, string | null>;
}

/** At most this many aisles in an `arrangeAisles`. */
export const MAX_AISLES = 100;

/** An aisle name a client may send, trimmed, or null. */
function aisleName(value: unknown): string | null {
	const aisle = typeof value === 'string' ? value.trim() : '';
	return aisle && aisle.length <= MAX_AISLE_NAME && !/[\r\n#@]/.test(aisle) && !aisle.startsWith('-') ? aisle : null;
}

/** A shop name a client may send (#138), trimmed, or null. */
export function shopName(value: unknown): string | null {
	const shop = typeof value === 'string' ? value.trim() : '';
	return shop && shop.length <= MAX_AISLE_NAME && !/[\r\n#]/.test(shop) ? shop : null;
}

/** At most this many shops. */
export const MAX_SHOPS = 20;

const SHOP_MESSAGE = `"shop" must be a shop name of one line, at most ${MAX_AISLE_NAME} characters, without "#".`;


export function isAisleOp(op: ListOp): op is AisleOp {
	return op.op === 'setAisle' || op.op === 'arrangeAisles';
}

/**
 * Writes to pantry.md (#33). The `/api/list` route runs them through the
 * PantryStore, not `GroceryStore.apply`: they are file writes, not SQLite.
 * Not queued offline.
 */
export type PantryOp =
	/** Appends the key's name as a staple (`- Name`), unless a staple of that name is there. */
	| { op: 'pantryAdd'; key: string }
	/** Removes the line of the key's name. With several, the answer has `pantryChoices` and the page sends `line`. */
	| { op: 'pantryRemove'; key: string; line?: PantryChoice }
	/**
	 * Appends a staple for each checked item that the pantry does not cover
	 * (#113), in one write. The answer has the added keys as `pantryAdded`.
	 */
	| { op: 'pantryAddChecked' };

/** The ops that `GroceryStore.apply` runs. */
export type GroceryOp = Exclude<ListOp, PantryOp | AisleOp>;

/** A pantry.md line: its 0-based index and its text as read. */
export interface PantryChoice {
	index: number;
	text: string;
}

export function isPantryOp(op: ListOp): op is PantryOp {
	return op.op === 'pantryAdd' || op.op === 'pantryRemove' || op.op === 'pantryAddChecked';
}

/**
 * The answer of `POST /api/list`: the list, plus `undo` when a removal deleted
 * something, plus `pantryChoices` when a `pantryRemove` matched several lines
 * (nothing was written), plus `pantryAdded` (the keys whose names it wrote)
 * after a `pantryAddChecked`.
 */
export type ListAnswer = GroceryListData & { undo?: string; pantryChoices?: PantryChoice[]; pantryAdded?: string[] };

const MAX_TEXT = 500;
const UNDO_ID = /^[A-Za-z0-9_-]{8,32}$/;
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
			const requestId = parseRequestId(o.requestId);
			if (requestId === false) return REQUEST_ID_MESSAGE;
			return requestId === undefined ? { op: 'add', text } : { op: 'add', text, requestId };
		}
		case 'remove':
			if (!isString(o.key)) return '"key" must be a non-empty string.';
			return { op: 'remove', key: o.key };
		case 'removeChecked':
			if (o.keys === undefined) return { op: 'removeChecked' };
			if (!Array.isArray(o.keys) || o.keys.length > MAX_KEYS || !o.keys.every((k) => isString(k))) {
				return '"keys" must be an array of non-empty strings.';
			}
			return { op: 'removeChecked', keys: [...new Set(o.keys as string[])] };
		case 'clear':
			return { op: 'clear' };
		case 'removePlan':
			return { op: 'removePlan' };
		case 'undo':
			if (typeof o.id !== 'string' || !UNDO_ID.test(o.id)) return '"id" must be an undo id from a removal.';
			return { op: 'undo', id: o.id };
		case 'setRecipe': {
			if (!isString(o.slug)) return '"slug" must be a non-empty string.';
			if (!isScaleInRange(o.scale)) return SCALE_RANGE_MESSAGE;
			if (!Array.isArray(o.keys) || o.keys.length > MAX_KEYS || !o.keys.every((k) => isString(k))) {
				return '"keys" must be an array of non-empty strings.';
			}
			return { op: 'setRecipe', slug: o.slug, scale: o.scale, keys: [...new Set(o.keys as string[])] };
		}
		case 'removeRecipe':
			if (!isString(o.path, 1000)) return '"path" must be a non-empty string.';
			return { op: 'removeRecipe', path: o.path };
		case 'buyAnyway':
			if (!isString(o.key)) return '"key" must be a non-empty string.';
			if (typeof o.on !== 'boolean') return '"on" must be true or false.';
			return { op: 'buyAnyway', key: o.key, on: o.on };
		case 'setShop': {
			if (!isString(o.key)) return '"key" must be a non-empty string.';
			const shop = shopName(o.shop);
			if (shop === null) return SHOP_MESSAGE;
			return { op: 'setShop', key: o.key, shop };
		}
		case 'pantryAdd':
			if (!isString(o.key)) return '"key" must be a non-empty string.';
			return { op: 'pantryAdd', key: o.key };
		case 'pantryAddChecked':
			return { op: 'pantryAddChecked' };
		case 'setAisle': {
			if (!isString(o.key)) return '"key" must be a non-empty string.';
			const aisle = aisleName(o.aisle);
			if (aisle === null) return `"aisle" must be an aisle name of one line, at most ${MAX_AISLE_NAME} characters, without "#" or "@".`;
			return { op: 'setAisle', key: o.key, aisle };
		}
		case 'arrangeAisles': {
			if (!Array.isArray(o.order) || o.order.length > MAX_AISLES) return `"order" must be a list of at most ${MAX_AISLES} aisle names.`;
			const order = o.order.map((a: unknown) => aisleName(a));
			if (order.some((a) => a === null)) return `Each aisle in "order" must be one line, at most ${MAX_AISLE_NAME} characters, without "#" or "@".`;
			if (o.shops === undefined && o.aisleShops === undefined) return { op: 'arrangeAisles', order: order as string[] };
			if (!Array.isArray(o.shops) || o.shops.length > MAX_SHOPS) return `"shops" must be a list of at most ${MAX_SHOPS} shop names.`;
			const shops = o.shops.map((s: unknown) => shopName(s));
			if (shops.some((s) => s === null)) return `Each shop in "shops" must be one line, at most ${MAX_AISLE_NAME} characters, without "#".`;
			const map = o.aisleShops;
			if (typeof map !== 'object' || map === null || Array.isArray(map) || Object.keys(map).length > MAX_AISLES + 1) {
				return '"aisleShops" must be an object of aisle name -> shop name or null.';
			}
			const aisleShops: Record<string, string | null> = {};
			for (const [a, s] of Object.entries(map)) {
				const aisle = aisleName(a);
				const shop = s === null ? null : shopName(s);
				if (aisle === null || (s !== null && shop === null)) return '"aisleShops" must be an object of aisle name -> shop name or null.';
				aisleShops[aisle] = shop;
			}
			return { op: 'arrangeAisles', order: order as string[], shops: shops as string[], aisleShops };
		}
		case 'pantryRemove': {
			if (!isString(o.key)) return '"key" must be a non-empty string.';
			if (o.line === undefined) return { op: 'pantryRemove', key: o.key };
			const line = o.line as Record<string, unknown> | null;
			if (
				typeof line !== 'object' ||
				line === null ||
				!Number.isSafeInteger(line.index) ||
				(line.index as number) < 0 ||
				typeof line.text !== 'string' ||
				line.text.length > MAX_TEXT
			) {
				return '"line" must be { "index": a line number, "text": the line }.';
			}
			return { op: 'pantryRemove', key: o.key, line: { index: line.index as number, text: line.text } };
		}
		default:
			return `Unknown "op": ${JSON.stringify(o.op)}.`;
	}
}
