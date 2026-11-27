/**
 * The queue of check-offs that are not on the server yet.
 *
 * Every check-off goes through this queue, online or not. The list page shows
 * the server's list with the queue applied on top (an overlay), so a check
 * stays visible while the request runs, while the device is offline, after an
 * offline reload, and when an invalidate is answered from the service worker's
 * cache. A `check` op sets a state and never toggles, so sending one twice is
 * harmless. Only check-offs are queued: `add` is not idempotent.
 */
import type { GroceryListData } from '#lib/grocery-types.ts';
import { ListRequestError, withChecked } from './grocery-client.ts';

export interface PendingCheck {
	key: string;
	checked: boolean;
}

export const QUEUE_STORAGE_KEY = 'dishdown.list.queue.v1';

/** The queue with one check added. A later check of the same key replaces the earlier one. */
export function enqueueCheck(queue: readonly PendingCheck[], key: string, checked: boolean): PendingCheck[] {
	return [...queue.filter((p) => p.key !== key), { key, checked }];
}

/** The queue without the checks that were sent. A check changed again meanwhile stays. */
export function removeSent(queue: readonly PendingCheck[], sent: readonly PendingCheck[]): PendingCheck[] {
	return queue.filter((p) => !sent.some((s) => s.key === p.key && s.checked === p.checked));
}

/** The list with the queued checks applied. Keys no longer on the list are ignored. */
export function applyPending(list: GroceryListData, queue: readonly PendingCheck[]): GroceryListData {
	let next = list;
	for (const p of queue) {
		const item = next.items.find((i) => i.key === p.key);
		if (item && item.checked !== p.checked) next = withChecked(next, p.key, p.checked);
	}
	return next;
}

/** Reads a stored queue. Anything malformed is dropped, never thrown. */
export function parseQueue(raw: string | null): PendingCheck[] {
	if (!raw) return [];
	let value: unknown;
	try {
		value = JSON.parse(raw);
	} catch {
		return [];
	}
	if (!Array.isArray(value)) return [];
	let queue: PendingCheck[] = [];
	for (const entry of value) {
		if (
			entry !== null &&
			typeof entry === 'object' &&
			typeof (entry as PendingCheck).key === 'string' &&
			(entry as PendingCheck).key !== '' &&
			typeof (entry as PendingCheck).checked === 'boolean'
		) {
			queue = enqueueCheck(queue, (entry as PendingCheck).key, (entry as PendingCheck).checked);
		}
	}
	return queue;
}

export interface QueueStorage {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
}

export function readQueue(storage: QueueStorage | null): PendingCheck[] {
	try {
		return parseQueue(storage?.getItem(QUEUE_STORAGE_KEY) ?? null);
	} catch {
		return [];
	}
}

/** Stores the queue. Returns false when storage is blocked or full. */
export function writeQueue(storage: QueueStorage | null, queue: readonly PendingCheck[]): boolean {
	if (!storage) return false;
	try {
		if (queue.length === 0) storage.removeItem(QUEUE_STORAGE_KEY);
		else storage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(queue));
		return true;
	} catch {
		return false;
	}
}

export interface FlushResult {
	/** Checks the server accepted or refused. Remove them from the queue. */
	done: PendingCheck[];
	/** The list from the last accepted check, or null when none was accepted. */
	list: GroceryListData | null;
	/** Checks the server refused (HTTP 400, 404, 409 or 422). They are dropped, not retried. */
	refused: number;
	/** True when the connection failed. The rest of the queue waits for the next flush. */
	offline: boolean;
}

/**
 * The statuses that mean the server read the check and refused it: bad request,
 * not found, conflict, unprocessable. Other statuses (a login page 401/403, a
 * timeout 408, a proxy limit 413, a rate limit 429, any 5xx) say nothing about
 * the check, so the check stays in the queue.
 */
const REFUSED_STATUSES: ReadonlySet<number> = new Set([400, 404, 409, 422]);

/**
 * Sends the queued checks in order. It stops at the first connection failure.
 * A refused check (for example a malformed key) is dropped, so it cannot block
 * the queue. Any other failure stops the flush like a connection failure.
 */
export async function flushQueue(
	queue: readonly PendingCheck[],
	send: (check: PendingCheck) => Promise<GroceryListData>
): Promise<FlushResult> {
	const result: FlushResult = { done: [], list: null, refused: 0, offline: false };
	for (const check of queue) {
		try {
			result.list = await send(check);
			result.done.push(check);
		} catch (e) {
			if (e instanceof ListRequestError && REFUSED_STATUSES.has(e.status)) {
				result.refused++;
				result.done.push(check);
				continue;
			}
			result.offline = true;
			break;
		}
	}
	return result;
}

/**
 * Wraps an async task so that only one run is in progress. A call during a run
 * gets the running promise; a call after it ends starts a new run.
 *
 * The slot is cleared in a chained `finally`, which runs after the assignment.
 * Clearing it inside the task fails when the task finishes without awaiting
 * (an empty queue): the task clears the slot first, then the assignment stores
 * the finished promise, and every later call returns it without running.
 */
export function singleFlight(task: () => Promise<void>): () => Promise<void> {
	let running: Promise<void> | null = null;
	return () => {
		running ??= task().finally(() => {
			running = null;
		});
		return running;
	};
}
