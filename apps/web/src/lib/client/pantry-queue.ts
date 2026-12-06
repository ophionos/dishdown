/**
 * Pantry changes made while the server was not reachable (#136): the pure
 * part. They are entries of the list queue (`list-queue.ts`), sent in order
 * to `POST /api/pantry`, or for the list's "Add to pantry" to `POST /api/list`.
 * The rules are in `docs/architecture.md`, "Offline".
 *
 * The pantry is line-based, because Obsidian can edit `pantry.md` meanwhile:
 * an add keeps its request id (the server skips one it applied before), and a
 * remove names the line as the page read it (the server deletes it only if the
 * same text is still there). Amount changes, moves, groups and the Markdown
 * editor stay online.
 */
import type { PantryGroup, PantryItemView, PantryLineRef } from '@dishdown/core';
import type { PantryPageData, PantryPageOp } from '#lib/pantry-types.ts';
import { newRequestId } from './retry-key.ts';
import type { PendingOp } from './list-queue.ts';

export type QueuedPantryOp = Extract<PantryPageOp, { op: 'add' | 'remove' }>;

/** One queued change of the pantry page. `id` is the request id of an add, else an id made on the device. */
export interface PendingPantryOp {
	kind: 'pantryOp';
	id: string;
	op: QueuedPantryOp;
}

/** The list's "Add to pantry" (`pantryAdd`): a set on the server, which skips a name that has a staple. */
export interface PendingPantryAdd {
	kind: 'listPantry';
	/** Used only on the device (dedupe and the Remove button). */
	id: string;
	key: string;
	/** The item's name, for the "Added offline" group. */
	name: string;
}

export function isPantryOpEntry(op: PendingOp): op is PendingPantryOp {
	return 'kind' in op && op.kind === 'pantryOp';
}

export function isPantryAddEntry(op: PendingOp): op is PendingPantryAdd {
	return 'kind' in op && op.kind === 'listPantry';
}

export function pendingPantryOps(queue: readonly PendingOp[]): PendingPantryOp[] {
	return queue.filter(isPantryOpEntry);
}

export function pendingPantryAdds(queue: readonly PendingOp[]): PendingPantryAdd[] {
	return queue.filter(isPantryAddEntry);
}

/** True for the pantry page changes that the queue can hold (an add needs its `requestId`). */
export function isQueuedPantryOp(op: PantryPageOp): op is QueuedPantryOp {
	return op.op === 'remove' || (op.op === 'add' && op.requestId !== undefined);
}

/** The queue with one pantry page change added, or null for a kind that stays online (or an add without its request id). */
export function enqueuePantryOp(queue: readonly PendingOp[], op: PantryPageOp, newId: () => string = newRequestId): PendingOp[] | null {
	if (op.op === 'add') {
		if (op.requestId === undefined) return null;
		const id = op.requestId;
		if (queue.some((p) => isPantryOpEntry(p) && p.id === id)) return [...queue];
		return [...queue, { kind: 'pantryOp', id, op }];
	}
	if (op.op === 'remove') {
		const { index, text } = op.line;
		// The same line is already queued for removal.
		if (queue.some((p) => isPantryOpEntry(p) && p.op.op === 'remove' && p.op.line.index === index && p.op.line.text === text)) return [...queue];
		return [...queue, { kind: 'pantryOp', id: newId(), op }];
	}
	return null;
}

/** The queue with one "Add to pantry" from the list. A later one for the same key is already queued: no change. */
export function enqueuePantryAdd(queue: readonly PendingOp[], key: string, name: string, newId: () => string = newRequestId): PendingOp[] {
	if (queue.some((p) => isPantryAddEntry(p) && p.key === key)) return [...queue];
	return [...queue, { kind: 'listPantry', id: newId(), key, name }];
}

/** The queue without the pantry entry with this id (the Remove button). */
export function removePantryEntry(queue: readonly PendingOp[], id: string): PendingOp[] {
	return queue.filter((p) => !((isPantryOpEntry(p) || isPantryAddEntry(p)) && p.id === id));
}

/** A line of the pantry page as shown with the queue applied. */
export interface PantryRow extends PantryItemView {
	/** `add`: a line not sent yet; `remove`: a line whose removal is not sent yet. */
	pending?: 'add' | 'remove';
	/** The queue entry to cancel. */
	queueId?: string;
}

export interface PantryRowGroup {
	heading: PantryGroup['heading'];
	items: PantryRow[];
}

const EMPHASIS_AMOUNT = /^\*([^*]+)\*\s+(\S.*)$/;

function rowOf(item: string, index: number, queueId: string): PantryRow {
	const em = EMPHASIS_AMOUNT.exec(item);
	return {
		index,
		text: `- ${item}`,
		amount: em ? em[1]!.trim() : null,
		name: em ? em[2]! : item,
		pending: 'add',
		queueId
	};
}

function groupFor(groups: PantryRowGroup[], ref: PantryLineRef | null): PantryRowGroup {
	// As the server: the heading is found by its text; without one, the items without a group.
	if (ref) {
		const found = groups.filter((g) => g.heading?.text === ref.text);
		if (found.length > 0) return found.reduce((a, b) => (Math.abs(b.heading!.index - ref.index) < Math.abs(a.heading!.index - ref.index) ? b : a));
	}
	return groups.find((g) => g.heading === null) ?? groups[0]!;
}

/**
 * The pantry with the queued changes on top: queued adds at the end of their
 * group (the number of a queued line is negative, never a file line), queued
 * removals marked on the line they name.
 */
export function applyPantryQueue(data: Pick<PantryPageData, 'groups'>, queue: readonly PendingOp[]): PantryRowGroup[] {
	const groups: PantryRowGroup[] = data.groups.map((g) => ({ heading: g.heading, items: g.items.map((i) => ({ ...i })) }));
	if (groups.length === 0) groups.push({ heading: null, items: [] });
	let n = 0;
	for (const p of pendingPantryOps(queue)) {
		if (p.op.op === 'add') {
			groupFor(groups, p.op.group).items.push(rowOf(p.op.item, -1 - n++, p.id));
		} else {
			const { index, text } = p.op.line;
			for (const g of groups) {
				const row = g.items.find((i) => i.pending !== 'add' && i.index === index && i.text === text);
				if (row) {
					row.pending = 'remove';
					row.queueId = p.id;
				}
			}
		}
	}
	return groups;
}
