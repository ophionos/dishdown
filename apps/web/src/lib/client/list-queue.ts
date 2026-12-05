/**
 * The queue of list changes that are not on the server yet: check-offs, and
 * items typed while offline (#112).
 *
 * Every check-off goes through this queue, online or not. The list page shows
 * the server's list with the queued checks applied on top (an overlay), so a
 * check stays visible while the request runs, while the device is offline,
 * after an offline reload, and when an invalidate is answered from the service
 * worker's cache. A `check` op sets a state and never toggles, so sending one
 * twice is harmless.
 *
 * An add goes into the queue only when it cannot reach the server. It keeps its
 * request id (`#lib/request-id.ts`), so a resend of an add that the server
 * already applied is skipped there. The page shows queued adds in their own
 * group; they are not part of the server list until the server accepts them.
 * Adding a recipe or a planned range is not queued.
 */
import type { GroceryListData } from '#lib/grocery-types.ts';
import { REQUEST_ID } from '#lib/request-id.ts';
import { ListRequestError, withChecked } from './grocery-client.ts';

export interface PendingCheck {
	key: string;
	checked: boolean;
}

export interface PendingAdd {
	/** The typed text, trimmed. */
	text: string;
	requestId: string;
}

export type PendingOp = PendingCheck | PendingAdd;

/** The add field's `maxlength`; the server refuses longer text. */
const MAX_ADD_TEXT = 500;

/**
 * v2 holds adds too (#112). A page of an older version reads v1 and would drop
 * the adds it does not know when it writes the queue back, so the two versions
 * use separate keys. v1 is read once when v2 is absent, and removed on write.
 */
export const QUEUE_STORAGE_KEY = 'dishdown.list.queue.v2';
export const LEGACY_QUEUE_STORAGE_KEY = 'dishdown.list.queue.v1';

export function isAdd(op: PendingOp): op is PendingAdd {
	return 'requestId' in op;
}

export function pendingAdds(queue: readonly PendingOp[]): PendingAdd[] {
	return queue.filter(isAdd);
}

export function pendingChecks(queue: readonly PendingOp[]): PendingCheck[] {
	return queue.filter((p): p is PendingCheck => !isAdd(p));
}

/** The queue with one check added. A later check of the same key replaces the earlier one. */
export function enqueueCheck(queue: readonly PendingOp[], key: string, checked: boolean): PendingOp[] {
	return [...queue.filter((p) => isAdd(p) || p.key !== key), { key, checked }];
}

/** The queue with one add at the end. An add with the same request id is already queued: no change. */
export function enqueueAdd(queue: readonly PendingOp[], text: string, requestId: string): PendingOp[] {
	if (queue.some((p) => isAdd(p) && p.requestId === requestId)) return [...queue];
	return [...queue, { text, requestId }];
}

function sameOp(a: PendingOp, b: PendingOp): boolean {
	if (isAdd(a) || isAdd(b)) return isAdd(a) && isAdd(b) && a.requestId === b.requestId;
	return a.key === b.key && a.checked === b.checked;
}

/** The queue without the ops that were sent. A check changed again meanwhile stays. */
export function removeSent(queue: readonly PendingOp[], sent: readonly PendingOp[]): PendingOp[] {
	return queue.filter((p) => !sent.some((s) => sameOp(s, p)));
}

/** The list with the queued checks applied. Keys no longer on the list, and adds, are ignored. */
export function applyPending(list: GroceryListData, queue: readonly PendingOp[]): GroceryListData {
	let next = list;
	for (const p of queue) {
		if (isAdd(p)) continue;
		const item = next.items.find((i) => i.key === p.key);
		if (item && item.checked !== p.checked) next = withChecked(next, p.key, p.checked);
	}
	return next;
}

/** Reads a stored queue. Anything malformed is dropped, never thrown. */
export function parseQueue(raw: string | null): PendingOp[] {
	if (!raw) return [];
	let value: unknown;
	try {
		value = JSON.parse(raw);
	} catch {
		return [];
	}
	if (!Array.isArray(value)) return [];
	let queue: PendingOp[] = [];
	for (const entry of value) {
		if (entry === null || typeof entry !== 'object') continue;
		const e = entry as Record<string, unknown>;
		if (typeof e.key === 'string' && e.key !== '' && typeof e.checked === 'boolean') {
			queue = enqueueCheck(queue, e.key, e.checked);
		} else if (
			typeof e.text === 'string' &&
			e.text.trim() !== '' &&
			e.text.length <= MAX_ADD_TEXT &&
			typeof e.requestId === 'string' &&
			REQUEST_ID.test(e.requestId)
		) {
			queue = enqueueAdd(queue, e.text.trim(), e.requestId);
		}
	}
	return queue;
}

export interface QueueStorage {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
}

export function readQueue(storage: QueueStorage | null): PendingOp[] {
	try {
		if (!storage) return [];
		const raw = storage.getItem(QUEUE_STORAGE_KEY) ?? storage.getItem(LEGACY_QUEUE_STORAGE_KEY);
		return parseQueue(raw);
	} catch {
		return [];
	}
}

/** Stores the queue. Returns false when storage is blocked or full. */
export function writeQueue(storage: QueueStorage | null, queue: readonly PendingOp[]): boolean {
	if (!storage) return false;
	try {
		storage.removeItem(LEGACY_QUEUE_STORAGE_KEY);
		if (queue.length === 0) storage.removeItem(QUEUE_STORAGE_KEY);
		else storage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(queue));
		return true;
	} catch {
		return false;
	}
}

export interface FlushResult {
	/** Ops the server accepted or refused. Remove them from the queue. */
	done: PendingOp[];
	/** The list from the last accepted op, or null when none was accepted. */
	list: GroceryListData | null;
	/** Ops the server refused (HTTP 400, 404, 409 or 422). They are dropped, not retried. */
	refused: PendingOp[];
	/** True when the connection failed. The rest of the queue waits for the next flush. */
	offline: boolean;
}

/**
 * The statuses that mean the server read the op and refused it: bad request,
 * not found, conflict, unprocessable. Other statuses (a login page 401/403, a
 * timeout 408, a proxy limit 413, a rate limit 429, any 5xx) say nothing about
 * the op, so the op stays in the queue.
 */
const REFUSED_STATUSES: ReadonlySet<number> = new Set([400, 404, 409, 422]);

/**
 * Sends the queued ops in order. It stops at the first connection failure.
 * A refused op (for example a malformed key) is dropped, so it cannot block
 * the queue. Any other failure stops the flush like a connection failure.
 */
export async function flushQueue(
	queue: readonly PendingOp[],
	send: (op: PendingOp) => Promise<GroceryListData>
): Promise<FlushResult> {
	const result: FlushResult = { done: [], list: null, refused: [], offline: false };
	for (const op of queue) {
		try {
			result.list = await send(op);
			result.done.push(op);
		} catch (e) {
			if (e instanceof ListRequestError && REFUSED_STATUSES.has(e.status)) {
				result.refused.push(op);
				result.done.push(op);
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
