/**
 * Client side of the shopping list: the API call and pure helpers for the
 * list page and the recipe page's "Add to list" dialog.
 */
import { parseErrorBody, type ErrorCode, type ErrorParams } from '#lib/error-codes.ts';
import type { GroceryItem, GroceryListData, ListAnswer, ListOp } from '#lib/grocery-types.ts';

/**
 * A request that failed. `message` is English; `code` and `params` (from the
 * server's body, or `noAnswer` / `refused` made here) give the translated text
 * through `errorText` (`error-text.ts`).
 */
export class ListRequestError extends Error {
	override name = 'ListRequestError';
	constructor(
		message: string,
		readonly status: number,
		readonly code?: ErrorCode,
		readonly params?: ErrorParams
	) {
		super(message);
	}
}

const NO_ANSWER = 'No answer from the server. The change may not be saved.';

/** A request that takes longer counts as no connection (weak signal often stalls). */
export const LIST_REQUEST_TIMEOUT_MS = 10_000;

/** Sends one operation and returns the list after it, with `undo` after a removal. */
export async function postListOp(op: ListOp, fetcher: typeof fetch = fetch): Promise<ListAnswer> {
	return postOp<ListAnswer>('/api/list', op, fetcher);
}

/**
 * POSTs one operation as JSON and returns the JSON answer. Throws a
 * ListRequestError: status 0 when the server is not reachable, else the HTTP
 * status with the server's message.
 */
export async function postOp<T>(url: string, op: unknown, fetcher: typeof fetch = fetch, timeoutMs = LIST_REQUEST_TIMEOUT_MS): Promise<T> {
	let res: Response;
	try {
		res = await fetcher(url, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(op),
			signal: AbortSignal.timeout(timeoutMs)
		});
	} catch {
		// A timeout can come after the server applied the change.
		throw new ListRequestError(NO_ANSWER, 0, 'noAnswer');
	}
	if (!res.ok) {
		let body = null;
		try {
			body = parseErrorBody(await res.json());
		} catch {
			// Not JSON: keep the generic message.
		}
		if (body) throw new ListRequestError(body.message, res.status, body.code, body.params);
		throw new ListRequestError(`The server refused the change (HTTP ${res.status}).`, res.status, 'refused', { status: res.status });
	}
	try {
		return (await res.json()) as T;
	} catch {
		// The time limit ran out while the body arrived: the server applied the
		// change, but this page has no answer. Status 0, like a lost connection.
		throw new ListRequestError(NO_ANSWER, 0, 'noAnswer');
	}
}

/** The list with one item's check state changed, for an optimistic update. */
export function withChecked(list: GroceryListData, key: string, checked: boolean): GroceryListData {
	return {
		...list,
		items: list.items.map((i) => (i.key === key ? { ...i, checked, checkedBy: checked ? i.checkedBy : null } : i))
	};
}

/** pantry.md (#33) covers the item and no reader chose "buy anyway": it is not to buy. */
export function isPantryCovered(item: GroceryItem): boolean {
	return item.pantry?.state === 'covered' && !item.pantry.buyAnyway;
}

/**
 * The items to buy, for the count, the aisles and Copy: without the covered
 * ones, and with the amount left for a partly covered one.
 */
export function itemsToBuy(items: readonly GroceryItem[]): GroceryItem[] {
	return items
		.filter((i) => !isPantryCovered(i))
		.map((i) => (i.pantry?.state === 'partial' && !i.pantry.buyAnyway ? { ...i, quantity: i.pantry.toBuy } : i));
}

/** Unchecked items first, each part in its given order. */
export function uncheckedFirst(items: readonly GroceryItem[]): GroceryItem[] {
	return [...items.filter((i) => !i.checked), ...items.filter((i) => i.checked)];
}

export type ListGrouping = 'category' | 'recipe';

export const GROUPING_STORAGE_KEY = 'dishdown.list.grouping.v1';

/** The shop the list page shows (#138), per device. */
export const SHOP_STORAGE_KEY = 'dishdown.list.shop.v1';

/**
 * The shop the list shows (#138): the stored choice when the household has
 * that shop and two shops or more, else null ("All shops").
 */
export function shopView(shops: readonly string[], stored: string | null): string | null {
	return shops.length > 1 && stored !== null && shops.includes(stored) ? stored : null;
}

/** The items to buy at `shop`, or all of them for null. */
export function itemsAtShop<T extends { shop: string | null }>(items: readonly T[], shop: string | null): T[] {
	return shop === null ? [...items] : items.filter((i) => i.shop === shop);
}

export function parseGrouping(value: string | null): ListGrouping {
	return value === 'recipe' ? 'recipe' : 'category';
}
