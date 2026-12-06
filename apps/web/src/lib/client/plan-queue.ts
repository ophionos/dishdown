/**
 * Plan changes made while the server was not reachable (#136): the pure part.
 * They are entries of the list queue (`list-queue.ts`, `PendingPlanOp`), sent
 * in order to `POST /api/plan`. The rules are in `docs/architecture.md`,
 * "Offline".
 *
 * Every queued kind is a set or carries a request id, so a resend changes
 * nothing twice. Meal type changes are not queued: the order moves by one
 * place, which a resend would repeat.
 *
 * A meal added offline has no server id. The page shows it with a negative
 * number made from its request id (`pendingMealIds`); a change of such a meal
 * edits its queued `addEntry`, and its removal drops that add.
 */
import type { PlanData, PlanEntryView, PlanOp, PlanRecipeOption, PlanRecipeRef, PlanWindowView } from '#lib/plan-types.ts';
import { newRequestId } from './retry-key.ts';
import type { PendingOp } from './list-queue.ts';

export type QueuedPlanOp = Extract<
	PlanOp,
	{ op: 'addEntry' | 'moveEntry' | 'setScale' | 'removeEntry' | 'setRedom' | 'setWindow' | 'setWindows' | 'copyWeek' }
>;

/** One queued plan change. `id` is the request id of an `addEntry` or `copyWeek`, else an id made on the device. */
export interface PendingPlanOp {
	kind: 'planOp';
	id: string;
	op: QueuedPlanOp;
}

const QUEUED_KINDS: ReadonlySet<string> = new Set([
	'addEntry',
	'moveEntry',
	'setScale',
	'removeEntry',
	'setRedom',
	'setWindow',
	'setWindows',
	'copyWeek'
]);

/** True for the plan changes that the queue can hold (an `addEntry` or `copyWeek` needs its `requestId`). */
export function isQueuedPlanOp(op: PlanOp): op is QueuedPlanOp {
	if (!QUEUED_KINDS.has(op.op)) return false;
	return (op.op !== 'addEntry' && op.op !== 'copyWeek') || typeof op.requestId === 'string';
}

export function isPlanOpEntry(op: PendingOp): op is PendingPlanOp {
	return 'kind' in op && op.kind === 'planOp';
}

export function pendingPlanOps(queue: readonly PendingOp[]): PendingPlanOp[] {
	return queue.filter(isPlanOpEntry);
}

function fnv(text: string): number {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 0x01000193) >>> 0;
	}
	return h;
}

/**
 * The page's numbers for the meals added offline: request id to a negative
 * number (never a server id). The same queue gives the same numbers.
 */
export function pendingMealIds(queue: readonly PendingOp[]): Map<string, number> {
	const ids = new Map<string, number>();
	const taken = new Set<number>();
	for (const p of queue) {
		if (!isPlanOpEntry(p) || p.op.op !== 'addEntry') continue;
		let n = -1 - (fnv(p.id) % 0x7fffffff);
		while (taken.has(n)) n--;
		taken.add(n);
		ids.set(p.id, n);
	}
	return ids;
}

function requestIdOf(queue: readonly PendingOp[], mealId: number): string | null {
	for (const [rid, n] of pendingMealIds(queue)) if (n === mealId) return rid;
	return null;
}

/** True when `op` names a meal that was added offline and is not on the server yet. */
export function refsPendingMeal(queue: readonly PendingOp[], op: PlanOp): boolean {
	return 'id' in op && op.op !== 'renameMealType' && op.op !== 'moveMealType' && op.op !== 'removeMealType' && op.op !== 'setMealTypeWindow' && op.op !== 'setTakesLeftovers' && requestIdOf(queue, op.id) !== null;
}

function sameEntry(p: PendingOp, id: number, kinds: readonly string[]): boolean {
	return isPlanOpEntry(p) && kinds.includes(p.op.op) && 'id' in p.op && p.op.id === id;
}

/** The queue with the queued add of request id `rid` changed by `edit`. */
function editAdd(queue: readonly PendingOp[], rid: string, edit: (op: Extract<QueuedPlanOp, { op: 'addEntry' }>) => QueuedPlanOp): PendingOp[] {
	return queue.map((p) => (isPlanOpEntry(p) && p.id === rid && p.op.op === 'addEntry' ? { ...p, op: edit(p.op) } : p));
}

/**
 * The queue with one plan change added, or null when the queue cannot hold it
 * (a kind that stays online, an add without its request id, or a change of
 * the leftovers of a meal that is not on the server yet: an add has no
 * leftovers field). A later change of the same meal and field replaces the
 * earlier one; the change of a meal added offline edits its queued add; a
 * removal drops the earlier changes of that meal.
 */
export function enqueuePlanOp(queue: readonly PendingOp[], op: PlanOp, newId: () => string = newRequestId): PendingOp[] | null {
	if (!isQueuedPlanOp(op)) return null;
	const entry = (id: string): PendingPlanOp => ({ kind: 'planOp', id, op });
	switch (op.op) {
		case 'addEntry':
		case 'copyWeek': {
			const rid = op.requestId!;
			if (queue.some((p) => isPlanOpEntry(p) && p.id === rid)) return [...queue];
			return [...queue, entry(rid)];
		}
		case 'moveEntry': {
			const rid = requestIdOf(queue, op.id);
			if (rid) return editAdd(queue, rid, (a) => ({ ...a, date: op.date, mealTypeId: op.mealTypeId }));
			return [...queue.filter((p) => !sameEntry(p, op.id, ['moveEntry'])), entry(newId())];
		}
		case 'setScale': {
			const rid = requestIdOf(queue, op.id);
			if (rid) return editAdd(queue, rid, (a) => ({ ...a, scale: op.scale }));
			return [...queue.filter((p) => !sameEntry(p, op.id, ['setScale'])), entry(newId())];
		}
		case 'setRedom':
			if (requestIdOf(queue, op.id)) return null;
			return [...queue.filter((p) => !sameEntry(p, op.id, ['setRedom'])), entry(newId())];
		case 'removeEntry': {
			const rid = requestIdOf(queue, op.id);
			if (rid) return queue.filter((p) => !(isPlanOpEntry(p) && p.id === rid));
			return [...queue.filter((p) => !sameEntry(p, op.id, ['moveEntry', 'setScale', 'setRedom', 'removeEntry'])), entry(newId())];
		}
		case 'setWindow': {
			const { date, mealTypeId } = op;
			return [
				...queue.filter((p) => !(isPlanOpEntry(p) && p.op.op === 'setWindow' && p.op.date === date && p.op.mealTypeId === mealTypeId)),
				entry(newId())
			];
		}
		case 'setWindows': {
			const { dates, mealTypeId } = op;
			const next: PendingOp[] = [];
			for (const p of queue) {
				if (isPlanOpEntry(p) && p.op.op === 'setWindow' && p.op.mealTypeId === mealTypeId && dates.includes(p.op.date)) continue;
				if (isPlanOpEntry(p) && p.op.op === 'setWindows' && p.op.mealTypeId === mealTypeId) {
					const rest = p.op.dates.filter((d) => !dates.includes(d));
					if (rest.length === 0) continue;
					if (rest.length !== p.op.dates.length) {
						next.push({ ...p, op: { ...p.op, dates: rest } });
						continue;
					}
				}
				next.push(p);
			}
			return [...next, entry(newId())];
		}
	}
}

/** The queue without the plan change with this id (the Remove button). */
export function removePlanOp(queue: readonly PendingOp[], id: string): PendingOp[] {
	return queue.filter((p) => !(isPlanOpEntry(p) && p.id === id));
}

/** The numbers of the meals that a queued change touches: the page marks them as not sent yet. */
export function queuedMealIds(queue: readonly PendingOp[]): Set<number> {
	const ids = new Set<number>(pendingMealIds(queue).values());
	for (const p of queue) {
		if (isPlanOpEntry(p) && (p.op.op === 'moveEntry' || p.op.op === 'setScale' || p.op.op === 'setRedom' || p.op.op === 'removeEntry')) ids.add(p.op.id);
	}
	return ids;
}

function recipeRef(slug: string, recipes: readonly PlanRecipeOption[]): PlanRecipeRef {
	const found = recipes.find((r) => r.slug === slug);
	// The note's path and nutrition are not known on the device: the meal counts as "missing" in the totals until it is sent.
	return { path: '', title: found?.title ?? slug, slug, totalTime: found?.totalTime ?? null, servings: null, multiplier: 1, nutrition: null };
}

/**
 * The plan with the queued changes applied on top, in queue order. A change
 * of a meal that is not in the plan shown (another week, or already gone) is
 * ignored. Copied weeks are not shown: the device does not have the source week's meals.
 */
export function applyPlanQueue(plan: PlanData, queue: readonly PendingOp[], recipes: readonly PlanRecipeOption[]): PlanData {
	const ops = pendingPlanOps(queue);
	if (ops.length === 0) return plan;
	const pendingIds = pendingMealIds(queue);
	let entries: PlanEntryView[] = [...plan.days.flatMap((d) => d.entries), ...plan.queue];
	// Windows set by the queue: date -> meal type -> window (null: cleared).
	const windows = new Map<string, Map<number, PlanWindowView['window'] | null>>();
	const setWindow = (date: string, mealTypeId: number, window: PlanWindowView['window'] | null) => {
		let day = windows.get(date);
		if (!day) windows.set(date, (day = new Map()));
		day.set(mealTypeId, window);
	};
	const replace = (id: number, change: (e: PlanEntryView) => PlanEntryView) => {
		entries = entries.map((e) => (e.id === id ? change(e) : e));
	};
	for (const { op, id: rid } of ops) {
		switch (op.op) {
			case 'addEntry':
				entries.push({
					id: pendingIds.get(rid)!,
					date: op.date,
					mealTypeId: op.mealTypeId,
					recipe: op.slug === null ? null : recipeRef(op.slug, recipes),
					label: op.slug === null ? op.label : null,
					scale: op.scale,
					redomPortions: null,
					leftoversOf: null,
					onList: false
				});
				break;
			case 'moveEntry': {
				const moved = entries.find((e) => e.id === op.id);
				if (moved) entries = [...entries.filter((e) => e !== moved), { ...moved, date: op.date, mealTypeId: op.mealTypeId }];
				break;
			}
			case 'setScale':
				replace(op.id, (e) => ({ ...e, scale: op.scale }));
				break;
			case 'setRedom':
				replace(op.id, (e) => ({ ...e, redomPortions: op.portions }));
				if (op.portions === null) entries = entries.filter((e) => e.leftoversOf?.id !== op.id);
				break;
			case 'removeEntry':
				entries = entries.filter((e) => e.id !== op.id && e.leftoversOf?.id !== op.id);
				break;
			case 'setWindow':
				setWindow(op.date, op.mealTypeId, op.window);
				break;
			case 'setWindows':
				for (const date of op.dates) setWindow(date, op.mealTypeId, op.window);
				break;
			case 'copyWeek':
				break;
		}
	}
	const days = plan.days.map((d) => {
		let dayWindows = d.windows;
		const set = windows.get(d.date);
		if (set) {
			dayWindows = dayWindows.filter((w) => !set.has(w.mealTypeId));
			for (const [mealTypeId, window] of set) {
				if (window !== null) dayWindows.push({ mealTypeId, window });
				else {
					const fallback = plan.mealTypes.find((m) => m.id === mealTypeId)?.defaultWindow ?? null;
					if (fallback) dayWindows.push({ mealTypeId, window: fallback, inherited: true });
				}
			}
		}
		return { ...d, windows: dayWindows, entries: entries.filter((e) => e.date === d.date) };
	});
	return { ...plan, days, queue: entries.filter((e) => e.date === null) };
}
