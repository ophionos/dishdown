/**
 * Client side of the shopping list: the API call and pure helpers for the
 * list page and the recipe page's "Add to list" dialog.
 */
import type { GroceryItem, GroceryListData, ListOp } from '#lib/grocery-types.ts';

export class ListRequestError extends Error {
	override name = 'ListRequestError';
	constructor(
		message: string,
		readonly status: number
	) {
		super(message);
	}
}

/** A request that takes longer counts as no connection (weak signal often stalls). */
export const LIST_REQUEST_TIMEOUT_MS = 10_000;

/** Sends one operation and returns the list after it. */
export async function postListOp(op: ListOp, fetcher: typeof fetch = fetch): Promise<GroceryListData> {
	return postOp<GroceryListData>('/api/list', op, fetcher);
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
		throw new ListRequestError('No answer from the server. The change may not be saved.', 0);
	}
	if (!res.ok) {
		let message = `The server refused the change (HTTP ${res.status}).`;
		try {
			const body = (await res.json()) as { message?: unknown };
			if (typeof body.message === 'string') message = body.message;
		} catch {
			// Not JSON: keep the generic message.
		}
		throw new ListRequestError(message, res.status);
	}
	try {
		return (await res.json()) as T;
	} catch {
		// The time limit ran out while the body arrived: the server applied the
		// change, but this page has no answer. Status 0, like a lost connection.
		throw new ListRequestError('No answer from the server. The change may not be saved.', 0);
	}
}

/** The list with one item's check state changed, for an optimistic update. */
export function withChecked(list: GroceryListData, key: string, checked: boolean): GroceryListData {
	return {
		...list,
		items: list.items.map((i) => (i.key === key ? { ...i, checked, checkedBy: checked ? i.checkedBy : null } : i))
	};
}

/** Unchecked items first, each part in its given order. */
export function uncheckedFirst(items: readonly GroceryItem[]): GroceryItem[] {
	return [...items.filter((i) => !i.checked), ...items.filter((i) => i.checked)];
}

export type ListGrouping = 'category' | 'recipe';

export const GROUPING_STORAGE_KEY = 'dishdown.list.grouping.v1';

export function parseGrouping(value: string | null): ListGrouping {
	return value === 'recipe' ? 'recipe' : 'category';
}
