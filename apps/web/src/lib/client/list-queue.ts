/**
 * The queue of list changes that are not on the server yet: check-offs, items
 * typed while offline (#112), and recipe adds and planned ranges added while
 * offline (#135).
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
 *
 * "Add to list" from a recipe page (`setRecipe`) and from the plan page (plan
 * `addToList`) is queued the same way when it cannot reach the server (#135).
 * Both are sets on the server: `setRecipe` replaces every row of the recipe,
 * and `addToList` rewrites each planned meal's rows, so a resend adds nothing
 * twice. Their `id` is a request id used only on the device (dedupe and the
 * Remove button); it is not sent. A late send uses the state of that moment:
 * a range sends the meals planned at send time. List removals are not queued.
 *
 * #136 adds plan changes (`PendingPlanOp`, `plan-queue.ts`), pantry page lines
 * (`PendingPantryOp`) and the list's "Add to pantry" (`PendingPantryAdd`,
 * `pantry-queue.ts`) to the same queue, sent in order. The rules are in
 * `docs/architecture.md`, "Offline".
 */
import { isPlanDate } from '@dishdown/core';
import type { GroceryListData } from '#lib/grocery-types.ts';
import type { PlanAnswer } from '#lib/plan-types.ts';
import { REQUEST_ID } from '#lib/request-id.ts';
import { parsePlanOp, type PlanOp } from '#lib/plan-types.ts';
import { parsePantryPageOp } from '#lib/pantry-types.ts';
import { isPlanOpEntry, isQueuedPlanOp, type PendingPlanOp } from './plan-queue.ts';
import { isPantryAddEntry, isPantryOpEntry, type PendingPantryAdd, type PendingPantryOp } from './pantry-queue.ts';
import { ListRequestError, postListOp, postOp, withChecked } from './grocery-client.ts';

export interface PendingCheck {
	key: string;
	checked: boolean;
}

export interface PendingAdd {
	/** The typed text, trimmed. */
	text: string;
	requestId: string;
}

/** A recipe page's "Add to list" (`setRecipe`), with the recipe title for the "Added offline" group. */
export interface PendingRecipe {
	kind: 'recipe';
	/** A request id, used only on the device. */
	id: string;
	slug: string;
	title: string;
	scale: number;
	/** Not empty: a removal is not queued. */
	keys: string[];
}

/** The plan page's "Add days to list" (plan `addToList`). */
export interface PendingPlanRange {
	kind: 'plan';
	/** A request id, used only on the device. */
	id: string;
	/** YYYY-MM-DD, not after `to`. */
	from: string;
	to: string;
}

export type PendingOp = PendingCheck | PendingAdd | PendingRecipe | PendingPlanRange | PendingPlanOp | PendingPantryOp | PendingPantryAdd;

/** The add field's `maxlength`; the server refuses longer text. */
const MAX_ADD_TEXT = 500;

/**
 * v4 holds plan changes and pantry lines too (#136); v3 added recipe adds and
 * planned ranges (#135); v2 added typed items (#112). A page of an older
 * version would drop the kinds it does not know when it writes the queue
 * back, so each version uses its own key. v3, else v2, else v1, is read once
 * when v4 is absent; every older key is removed on write.
 */
export const QUEUE_STORAGE_KEY = 'dishdown.list.queue.v4';
export const V3_QUEUE_STORAGE_KEY = 'dishdown.list.queue.v3';
export const V2_QUEUE_STORAGE_KEY = 'dishdown.list.queue.v2';
export const LEGACY_QUEUE_STORAGE_KEY = 'dishdown.list.queue.v1';
/** Every key the queue was ever stored under, newest first. */
export const QUEUE_STORAGE_KEYS: readonly string[] = [QUEUE_STORAGE_KEY, V3_QUEUE_STORAGE_KEY, V2_QUEUE_STORAGE_KEY, LEGACY_QUEUE_STORAGE_KEY];

export function isCheck(op: PendingOp): op is PendingCheck {
	return !('kind' in op) && 'key' in op;
}

export function isAdd(op: PendingOp): op is PendingAdd {
	return !('kind' in op) && 'requestId' in op;
}

export function isRecipe(op: PendingOp): op is PendingRecipe {
	return 'kind' in op && op.kind === 'recipe';
}

export function isPlanRange(op: PendingOp): op is PendingPlanRange {
	return 'kind' in op && op.kind === 'plan';
}

export function pendingAdds(queue: readonly PendingOp[]): PendingAdd[] {
	return queue.filter(isAdd);
}

export function pendingChecks(queue: readonly PendingOp[]): PendingCheck[] {
	return queue.filter(isCheck);
}

export function pendingRecipes(queue: readonly PendingOp[]): PendingRecipe[] {
	return queue.filter(isRecipe);
}

export function pendingPlanRanges(queue: readonly PendingOp[]): PendingPlanRange[] {
	return queue.filter(isPlanRange);
}

/** The queue with one check added. A later check of the same key replaces the earlier one. */
export function enqueueCheck(queue: readonly PendingOp[], key: string, checked: boolean): PendingOp[] {
	return [...queue.filter((p) => !isCheck(p) || p.key !== key), { key, checked }];
}

/** The queue with one add at the end. An add with the same request id is already queued: no change. */
export function enqueueAdd(queue: readonly PendingOp[], text: string, requestId: string): PendingOp[] {
	if (queue.some((p) => isAdd(p) && p.requestId === requestId)) return [...queue];
	return [...queue, { text, requestId }];
}

/** The queue with one recipe add at the end. A later entry for the same slug replaces the earlier one. */
export function enqueueRecipe(queue: readonly PendingOp[], entry: PendingRecipe): PendingOp[] {
	return [...queue.filter((p) => !isRecipe(p) || p.slug !== entry.slug), entry];
}

/** The queue with one planned range at the end. A range with the same id is already queued: no change. */
export function enqueuePlanRange(queue: readonly PendingOp[], entry: PendingPlanRange): PendingOp[] {
	if (queue.some((p) => isPlanRange(p) && p.id === entry.id)) return [...queue];
	return [...queue, entry];
}

/** The device-only id of an entry the user can remove (an add, a recipe or a range); null for a check. */
function entryId(op: PendingOp): string | null {
	if (isAdd(op)) return op.requestId;
	if ('kind' in op) return op.id;
	return null;
}

function sameOp(a: PendingOp, b: PendingOp): boolean {
	if (isCheck(a) || isCheck(b)) return isCheck(a) && isCheck(b) && a.key === b.key && a.checked === b.checked;
	if (isPlanOpEntry(a) || isPantryOpEntry(a)) {
		// A coalesced entry keeps its id: an edit made while it was sent is a different entry.
		return (isPlanOpEntry(b) || isPantryOpEntry(b)) && a.id === b.id && JSON.stringify(a.op) === JSON.stringify(b.op);
	}
	return entryId(a) === entryId(b);
}

/** The queue without the ops that were sent. A check changed again meanwhile stays. */
export function removeSent(queue: readonly PendingOp[], sent: readonly PendingOp[]): PendingOp[] {
	return queue.filter((p) => !sent.some((s) => sameOp(s, p)));
}

/** The queue without the add, recipe or range with this id (the Remove button). */
export function removePending(queue: readonly PendingOp[], id: string): PendingOp[] {
	return queue.filter((p) => entryId(p) !== id);
}

/** The list with the queued checks applied. Keys no longer on the list, and other kinds, are ignored. */
export function applyPending(list: GroceryListData, queue: readonly PendingOp[]): GroceryListData {
	let next = list;
	for (const p of queue) {
		if (!isCheck(p)) continue;
		const item = next.items.find((i) => i.key === p.key);
		if (item && item.checked !== p.checked) next = withChecked(next, p.key, p.checked);
	}
	return next;
}

function isRequestId(value: unknown): value is string {
	return typeof value === 'string' && REQUEST_ID.test(value);
}

function parseRecipe(e: Record<string, unknown>): PendingRecipe | null {
	const { kind, id, slug, title, scale, keys } = e;
	if (kind !== 'recipe' || !isRequestId(id)) return null;
	if (typeof slug !== 'string' || slug === '' || typeof title !== 'string') return null;
	if (typeof scale !== 'number' || !Number.isFinite(scale) || scale <= 0) return null;
	if (!Array.isArray(keys) || keys.length === 0 || !keys.every((k) => typeof k === 'string')) return null;
	return { kind, id, slug, title, scale, keys: keys as string[] };
}

function parsePlanRange(e: Record<string, unknown>): PendingPlanRange | null {
	const { kind, id, from, to } = e;
	if (kind !== 'plan' || !isRequestId(id)) return null;
	if (typeof from !== 'string' || typeof to !== 'string' || !isPlanDate(from) || !isPlanDate(to) || from > to) return null;
	return { kind, id, from, to };
}

/** The plan change, pantry line or "Add to pantry" entry of v4, or null. */
function parseOtherKind(e: Record<string, unknown>): PendingPlanOp | PendingPantryOp | PendingPantryAdd | null {
	const { kind, id } = e;
	if (!isRequestId(id)) return null;
	if (kind === 'planOp') {
		const op = parsePlanOp(e.op);
		if (typeof op === 'string' || !isQueuedPlanOp(op)) return null;
		// An add or a copy is known by its request id.
		if ((op.op === 'addEntry' || op.op === 'copyWeek') && op.requestId !== id) return null;
		return { kind, id, op };
	}
	if (kind === 'pantryOp') {
		const op = parsePantryPageOp(e.op);
		if (typeof op === 'string' || (op.op !== 'add' && op.op !== 'remove')) return null;
		if (op.op === 'add' && op.requestId !== id) return null;
		return { kind, id, op };
	}
	if (kind === 'listPantry') {
		if (typeof e.key !== 'string' || e.key === '' || typeof e.name !== 'string') return null;
		return { kind, id, key: e.key, name: e.name };
	}
	return null;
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
		if ('kind' in e) {
			const recipe = parseRecipe(e);
			if (recipe) queue = enqueueRecipe(queue, recipe);
			const range = parsePlanRange(e);
			if (range) queue = enqueuePlanRange(queue, range);
			const other = parseOtherKind(e);
			if (other && !queue.some((p) => 'kind' in p && p.id === other.id && p.kind === other.kind)) queue = [...queue, other];
		} else if (typeof e.key === 'string' && e.key !== '' && typeof e.checked === 'boolean') {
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
	return currentQueue(storage, []);
}

/**
 * The queue as it is stored now; `fallback` (a page's copy) when there is no storage or
 * it cannot be read. A page changes the queue from this, never from its copy: another
 * writer in the same tab (the plan page's range form, the layout's send) does not update
 * the copy, and the `storage` event fires only in other tabs. A queued change written
 * from an old copy dropped a queued range (#186).
 */
export function currentQueue(storage: QueueStorage | null, fallback: readonly PendingOp[]): PendingOp[] {
	try {
		if (!storage) return [...fallback];
		const raw =
			storage.getItem(QUEUE_STORAGE_KEY) ??
			storage.getItem(V3_QUEUE_STORAGE_KEY) ??
			storage.getItem(V2_QUEUE_STORAGE_KEY) ??
			storage.getItem(LEGACY_QUEUE_STORAGE_KEY);
		return parseQueue(raw);
	} catch {
		return [...fallback];
	}
}

/** Stores the queue. Returns false when storage is blocked or full. */
export function writeQueue(storage: QueueStorage | null, queue: readonly PendingOp[]): boolean {
	if (!storage) return false;
	try {
		storage.removeItem(LEGACY_QUEUE_STORAGE_KEY);
		storage.removeItem(V2_QUEUE_STORAGE_KEY);
		storage.removeItem(V3_QUEUE_STORAGE_KEY);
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
	/** The list from the last accepted list op, or null when none was accepted. A planned range answers no list. */
	list: GroceryListData | null;
	/** Ops the server refused (HTTP 400, 404, 409 or 422, or a read-only sign-in's 403). They are dropped, not retried. */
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
 * True when the server read the op and refused it. A 403 counts only with the
 * code `readOnlyUser` (#139): a read-only sign-in can never send that op, so it
 * must not block the queue. A proxy's or login page's 403 has no code.
 */
export function isRefusal(e: unknown): boolean {
	if (!(e instanceof ListRequestError)) return false;
	return REFUSED_STATUSES.has(e.status) || (e.status === 403 && e.code === 'readOnlyUser');
}

/**
 * Sends the queued ops in order. It stops at the first connection failure.
 * A refused op (for example a malformed key) is dropped, so it cannot block
 * the queue. Any other failure stops the flush like a connection failure.
 * `send` answers the list after the op, or null when the op answers no list.
 */
export async function flushQueue(
	queue: readonly PendingOp[],
	send: (op: PendingOp) => Promise<GroceryListData | null>
): Promise<FlushResult> {
	const result: FlushResult = { done: [], list: null, refused: [], offline: false };
	for (const op of queue) {
		try {
			const list = await send(op);
			if (list) result.list = list;
			result.done.push(op);
		} catch (e) {
			if (isRefusal(e)) {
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

/** Sends one plan change to `POST /api/plan`; `week` (a Monday) makes the answer that week. */
export function sendPlanOp(op: PlanOp, week?: string, fetcher: typeof fetch = fetch): Promise<PlanAnswer> {
	return postOp<PlanAnswer>(week ? `/api/plan?week=${week}` : '/api/plan', op, fetcher);
}

/**
 * Sends one queued op to its endpoint: checks, typed items, recipe adds and
 * "Add to pantry" to `POST /api/list`, a planned range and plan changes to
 * `POST /api/plan` (no `?week=`: the answer's week is not used), pantry lines
 * to `POST /api/pantry`. The list after a list op, or null for the others.
 * Shared by the list page, the plan and pantry pages and the layout's flush.
 */
export async function sendPendingOp(op: PendingOp, fetcher: typeof fetch = fetch): Promise<GroceryListData | null> {
	if (isPlanOpEntry(op)) {
		await sendPlanOp(op.op, undefined, fetcher);
		return null;
	}
	if (isPantryOpEntry(op)) {
		await postOp('/api/pantry', op.op, fetcher);
		return null;
	}
	if (isPantryAddEntry(op)) return postListOp({ op: 'pantryAdd', key: op.key }, fetcher);
	if (isPlanRange(op)) {
		await postOp<PlanAnswer>('/api/plan', { op: 'addToList', from: op.from, to: op.to }, fetcher);
		return null;
	}
	if (isRecipe(op)) return postListOp({ op: 'setRecipe', slug: op.slug, scale: op.scale, keys: op.keys }, fetcher);
	if (isAdd(op)) return postListOp({ op: 'add', text: op.text, requestId: op.requestId }, fetcher);
	return postListOp({ op: 'check', key: op.key, checked: op.checked }, fetcher);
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

let exclusiveTail: Promise<unknown> = Promise.resolve();

/**
 * Runs `task` when no other queue send is running: in this page (the layout's
 * flush and a page's flush never overlap), and across tabs where the browser
 * has Web Locks. A resend of a removal would otherwise be refused as "gone"
 * and reported. The task reads the queue from storage when it starts.
 */
export function exclusive<T>(task: () => Promise<T>): Promise<T> {
	const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
	const guarded = locks ? () => locks.request('dishdown-queue', task) : task;
	const run = exclusiveTail.then(guarded, guarded);
	exclusiveTail = run.catch(() => undefined);
	return run;
}

/**
 * The ops to send now. While the shopping list is off (#124) its ops stay
 * stored (as since #135): they would be refused and dropped, and the list can
 * come back. Plan changes and pantry lines are always sent: a feature that is
 * off answers a JSON 404 (`featureOff`), which refuses them, and the page says
 * so (docs/architecture.md, "Offline").
 */
export function sendableOps(queue: readonly PendingOp[], features: { list: boolean }): PendingOp[] {
	return features.list ? [...queue] : queue.filter((op) => isPlanOpEntry(op) || isPantryOpEntry(op));
}
