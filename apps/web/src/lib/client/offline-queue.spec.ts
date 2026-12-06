import { describe, expect, it } from 'vitest';
import type { PantryGroup } from '@dishdown/core';
import type { PlanData, PlanEntryView, PlanOp, PlanRecipeOption } from '#lib/plan-types.ts';
import { ListRequestError } from './grocery-client.ts';
import {
	flushQueue,
	parseQueue,
	removeSent,
	sendPendingOp,
	sendableOps,
	writeQueue,
	exclusive,
	type PendingOp,
	type QueueStorage
} from './list-queue.ts';
import {
	applyPlanQueue,
	enqueuePlanOp,
	isQueuedPlanOp,
	pendingMealIds,
	queuedMealIds,
	refsPendingMeal,
	removePlanOp,
	type PendingPlanOp
} from './plan-queue.ts';
import {
	applyPantryQueue,
	enqueuePantryAdd,
	enqueuePantryOp,
	isQueuedPantryOp,
	removePantryEntry,
	type PendingPantryOp
} from './pantry-queue.ts';

const idA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const idB = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const idC = 'cccccccccccccccccccccccccccccccc';

function ids(): () => string {
	let n = 0;
	return () => `gen${String(++n).padStart(16, '0')}`;
}

const entry = (id: number, extra: Partial<PlanEntryView> = {}): PlanEntryView => ({
	id,
	date: '2026-12-07',
	mealTypeId: 1,
	recipe: null,
	label: `meal ${id}`,
	scale: 1,
	redomPortions: null,
	leftoversOf: null,
	onList: false,
	...extra
});

const plan: PlanData = {
	locale: 'pt-PT',
	from: '2026-12-07',
	to: '2026-12-13',
	mealTypes: [
		{ id: 1, name: 'Almoço', takesLeftovers: true, defaultWindow: { kind: 'home', start: 720, end: 780 } },
		{ id: 2, name: 'Jantar', takesLeftovers: true, defaultWindow: null }
	],
	days: ['2026-12-07', '2026-12-08'].map((date) => ({
		date,
		windows: [{ mealTypeId: 1, window: { kind: 'home' as const, start: 720, end: 780 }, inherited: true as const }],
		entries: date === '2026-12-07' ? [entry(5), entry(6, { redomPortions: 2 }), entry(7, { leftoversOf: { id: 6, date: '2026-12-07', title: 'meal 6' }, mealTypeId: 2 })] : []
	})),
	queue: [entry(9, { date: null, mealTypeId: null })],
	revision: 4
};

const recipes: PlanRecipeOption[] = [{ slug: 'sopa', title: 'Sopa', totalTime: 30 }];

const add = (requestId: string, over: Partial<Extract<PlanOp, { op: 'addEntry' }>> = {}): PlanOp => ({
	op: 'addEntry',
	date: '2026-12-08',
	mealTypeId: 2,
	slug: 'sopa',
	label: null,
	scale: 1,
	requestId,
	...over
});

function planOps(queue: readonly PendingOp[]): PlanOp[] {
	return queue.map((p) => (p as PendingPlanOp).op);
}

describe('plan queue (#136)', () => {
	it('queues only the kinds that are sets or carry a request id', () => {
		expect(isQueuedPlanOp({ op: 'setScale', id: 1, scale: 2 })).toBe(true);
		expect(isQueuedPlanOp({ op: 'addEntry', date: null, mealTypeId: null, slug: null, label: 'x', scale: 1 })).toBe(false);
		expect(isQueuedPlanOp(add(idA))).toBe(true);
		expect(isQueuedPlanOp({ op: 'copyWeek', from: '2026-12-07', to: '2026-12-14' })).toBe(false);
		expect(isQueuedPlanOp({ op: 'addToList', from: '2026-12-07', to: '2026-12-08' })).toBe(false);
		expect(isQueuedPlanOp({ op: 'addMealType', name: 'Lanche', requestId: idA })).toBe(false);
		expect(isQueuedPlanOp({ op: 'moveMealType', id: 1, offset: 1 })).toBe(false);
		expect(enqueuePlanOp([], { op: 'removeMealType', id: 1 })).toBeNull();
	});

	it('keeps an add once per request id', () => {
		const q = enqueuePlanOp(enqueuePlanOp([], add(idA))!, add(idA))!;
		expect(q).toHaveLength(1);
		expect(q[0]).toMatchObject({ kind: 'planOp', id: idA });
	});

	it('a later change of the same meal and field replaces the earlier one', () => {
		const newId = ids();
		let q = enqueuePlanOp([], { op: 'setScale', id: 5, scale: 2 }, newId)!;
		q = enqueuePlanOp(q, { op: 'setScale', id: 6, scale: 3 }, newId)!;
		q = enqueuePlanOp(q, { op: 'setScale', id: 5, scale: 4 }, newId)!;
		expect(planOps(q)).toEqual([
			{ op: 'setScale', id: 6, scale: 3 },
			{ op: 'setScale', id: 5, scale: 4 }
		]);
		q = enqueuePlanOp(q, { op: 'moveEntry', id: 5, date: null, mealTypeId: null }, newId)!;
		q = enqueuePlanOp(q, { op: 'moveEntry', id: 5, date: '2026-12-09', mealTypeId: 1 }, newId)!;
		expect(planOps(q).filter((o) => o.op === 'moveEntry')).toEqual([{ op: 'moveEntry', id: 5, date: '2026-12-09', mealTypeId: 1 }]);
	});

	it('a change of a meal added offline edits its queued add', () => {
		let q = enqueuePlanOp([], add(idA))!;
		const n = pendingMealIds(q).get(idA)!;
		expect(n).toBeLessThan(0);
		expect(refsPendingMeal(q, { op: 'setScale', id: n, scale: 2 })).toBe(true);
		expect(refsPendingMeal(q, { op: 'setScale', id: 5, scale: 2 })).toBe(false);
		q = enqueuePlanOp(q, { op: 'setScale', id: n, scale: 2 })!;
		q = enqueuePlanOp(q, { op: 'moveEntry', id: n, date: null, mealTypeId: null })!;
		expect(planOps(q)).toEqual([add(idA, { scale: 2, date: null, mealTypeId: null })]);
	});

	it('leftovers of a meal that is not on the server yet cannot be queued', () => {
		const q = enqueuePlanOp([], add(idA))!;
		const n = pendingMealIds(q).get(idA)!;
		expect(enqueuePlanOp(q, { op: 'setRedom', id: n, portions: 2 })).toBeNull();
		expect(enqueuePlanOp(q, { op: 'setRedom', id: 5, portions: 2 })).not.toBeNull();
	});

	it('removing a meal added offline drops its add; removing another drops its earlier changes', () => {
		const newId = ids();
		let q = enqueuePlanOp([], add(idA), newId)!;
		q = enqueuePlanOp(q, add(idB, { slug: null, label: 'Pizza' }), newId)!;
		const n = pendingMealIds(q).get(idA)!;
		q = enqueuePlanOp(q, { op: 'removeEntry', id: n }, newId)!;
		expect(q.map((p) => (p as PendingPlanOp).id)).toEqual([idB]);

		q = enqueuePlanOp(q, { op: 'setScale', id: 5, scale: 2 }, newId)!;
		q = enqueuePlanOp(q, { op: 'moveEntry', id: 5, date: null, mealTypeId: null }, newId)!;
		q = enqueuePlanOp(q, { op: 'setScale', id: 6, scale: 2 }, newId)!;
		q = enqueuePlanOp(q, { op: 'removeEntry', id: 5 }, newId)!;
		q = enqueuePlanOp(q, { op: 'removeEntry', id: 5 }, newId)!;
		expect(planOps(q)).toEqual([add(idB, { slug: null, label: 'Pizza' }), { op: 'setScale', id: 6, scale: 2 }, { op: 'removeEntry', id: 5 }]);
	});

	it('a window replaces the earlier one of the same day and meal type; a week narrows the earlier ones', () => {
		const newId = ids();
		const win = { kind: 'away' as const };
		let q = enqueuePlanOp([], { op: 'setWindow', date: '2026-12-07', mealTypeId: 1, window: null }, newId)!;
		q = enqueuePlanOp(q, { op: 'setWindow', date: '2026-12-07', mealTypeId: 1, window: win }, newId)!;
		q = enqueuePlanOp(q, { op: 'setWindow', date: '2026-12-08', mealTypeId: 2, window: win }, newId)!;
		expect(planOps(q)).toHaveLength(2);
		q = enqueuePlanOp(q, { op: 'setWindows', mealTypeId: 1, dates: ['2026-12-07', '2026-12-09'], window: null }, newId)!;
		expect(planOps(q)).toEqual([
			{ op: 'setWindow', date: '2026-12-08', mealTypeId: 2, window: win },
			{ op: 'setWindows', mealTypeId: 1, dates: ['2026-12-07', '2026-12-09'], window: null }
		]);
		q = enqueuePlanOp(q, { op: 'setWindows', mealTypeId: 1, dates: ['2026-12-09', '2026-12-10'], window: win }, newId)!;
		expect(planOps(q)[1]).toEqual({ op: 'setWindows', mealTypeId: 1, dates: ['2026-12-07'], window: null });
		q = enqueuePlanOp(q, { op: 'setWindows', mealTypeId: 1, dates: ['2026-12-07'], window: win }, newId)!;
		expect(planOps(q)).toHaveLength(3);
	});

	it('removes one change by id', () => {
		const q = enqueuePlanOp(enqueuePlanOp([], add(idA))!, add(idB))!;
		expect(removePlanOp(q, idA).map((p) => (p as PendingPlanOp).id)).toEqual([idB]);
	});

	describe('overlay', () => {
		const apply = (ops: PlanOp[]) => {
			const newId = ids();
			let q: PendingOp[] = [];
			for (const op of ops) q = enqueuePlanOp(q, op, newId)!;
			return { q, view: applyPlanQueue(plan, q, recipes) };
		};

		it('returns the same plan when nothing is queued', () => {
			expect(applyPlanQueue(plan, [{ key: 'a', checked: true }], recipes)).toBe(plan);
		});

		it('shows an add in its slot, with the recipe title, and marks it', () => {
			const { q, view } = apply([add(idA), add(idB, { date: null, mealTypeId: null, slug: null, label: 'Pizza' })]);
			const added = view.days[1]!.entries[0]!;
			expect(added).toMatchObject({ id: pendingMealIds(q).get(idA), mealTypeId: 2, recipe: { title: 'Sopa', slug: 'sopa', totalTime: 30 }, label: null });
			expect(view.queue.map((e) => e.label)).toEqual(['meal 9', 'Pizza']);
			expect(queuedMealIds(q).has(added.id)).toBe(true);
			// The plan from the server is not changed.
			expect(plan.days[1]!.entries).toEqual([]);
		});

		it('moves, scales and removes meals; a removed Redom meal takes its leftovers along', () => {
			const { view } = apply([
				{ op: 'moveEntry', id: 5, date: '2026-12-08', mealTypeId: 2 },
				{ op: 'setScale', id: 9, scale: 2 },
				{ op: 'removeEntry', id: 6 }
			]);
			expect(view.days[0]!.entries.map((e) => e.id)).toEqual([]);
			expect(view.days[1]!.entries.map((e) => [e.id, e.mealTypeId])).toEqual([[5, 2]]);
			expect(view.queue[0]!.scale).toBe(2);
		});

		it('a meal moved out of the week leaves the view; a move to the queue enters it', () => {
			const { view } = apply([
				{ op: 'moveEntry', id: 5, date: '2026-12-20', mealTypeId: 1 },
				{ op: 'moveEntry', id: 6, date: null, mealTypeId: null }
			]);
			expect(view.days[0]!.entries.map((e) => e.id)).toEqual([7]);
			expect(view.queue.map((e) => e.id)).toEqual([9, 6]);
		});

		it('sets leftovers portions and ends them', () => {
			const { view } = apply([{ op: 'setRedom', id: 5, portions: 3 }]);
			expect(view.days[0]!.entries.find((e) => e.id === 5)!.redomPortions).toBe(3);
			const ended = apply([{ op: 'setRedom', id: 6, portions: null }]).view;
			expect(ended.days[0]!.entries.map((e) => e.id)).toEqual([5, 6]);
			expect(ended.days[0]!.entries.find((e) => e.id === 6)!.redomPortions).toBeNull();
		});

		it('applies windows, falling back to the default when cleared', () => {
			const away = { kind: 'away' as const };
			const { view } = apply([
				{ op: 'setWindow', date: '2026-12-07', mealTypeId: 1, window: away },
				{ op: 'setWindows', mealTypeId: 2, dates: ['2026-12-07', '2026-12-08'], window: { kind: 'home', start: 1100, end: 1200 } },
				{ op: 'setWindow', date: '2026-12-08', mealTypeId: 1, window: null }
			]);
			expect(view.days[0]!.windows).toEqual([
				{ mealTypeId: 1, window: away },
				{ mealTypeId: 2, window: { kind: 'home', start: 1100, end: 1200 } }
			]);
			expect(view.days[1]!.windows.find((w) => w.mealTypeId === 1)).toEqual({
				mealTypeId: 1,
				window: { kind: 'home', start: 720, end: 780 },
				inherited: true
			});
		});
	});
});

describe('pantry queue (#136)', () => {
	const groups: PantryGroup[] = [
		{ heading: null, items: [{ index: 0, text: '- sal', amount: null, name: 'sal' }] },
		{
			heading: { index: 2, text: '## Frescos', title: 'Frescos' },
			items: [{ index: 3, text: '- *1 kg* arroz', amount: '1 kg', name: 'arroz' }]
		}
	];
	const heading = { index: 2, text: '## Frescos' };

	it('queues an add with its request id and a remove, and nothing else', () => {
		expect(isQueuedPantryOp({ op: 'add', group: null, item: 'x', requestId: idA })).toBe(true);
		expect(isQueuedPantryOp({ op: 'add', group: null, item: 'x' })).toBe(false);
		expect(isQueuedPantryOp({ op: 'remove', line: { index: 1, text: '- x' } })).toBe(true);
		expect(isQueuedPantryOp({ op: 'addGroup', name: 'x' })).toBe(false);
		expect(enqueuePantryOp([], { op: 'set', line: { index: 1, text: '- x' }, item: 'y' })).toBeNull();
	});

	it('keeps one add per request id and one remove per line', () => {
		let q = enqueuePantryOp([], { op: 'add', group: null, item: 'leite', requestId: idA })!;
		q = enqueuePantryOp(q, { op: 'add', group: null, item: 'leite', requestId: idA })!;
		const line = { index: 3, text: '- *1 kg* arroz' };
		q = enqueuePantryOp(q, { op: 'remove', line }, ids())!;
		q = enqueuePantryOp(q, { op: 'remove', line: { ...line } }, ids())!;
		expect(q).toHaveLength(2);
	});

	it('shows added lines in their group by heading text, and marks removed lines', () => {
		const newId = ids();
		let q = enqueuePantryOp([], { op: 'add', group: heading, item: pantryItem('2 l', 'leite'), requestId: idA }, newId)!;
		q = enqueuePantryOp(q, { op: 'add', group: { index: 40, text: '## Gone' }, item: 'sal grosso', requestId: idB }, newId)!;
		q = enqueuePantryOp(q, { op: 'remove', line: { index: 3, text: '- *1 kg* arroz' } }, newId)!;
		const rows = applyPantryQueue({ groups }, q);
		expect(rows[1]!.items.map((i) => [i.name, i.amount, i.pending])).toEqual([
			['arroz', '1 kg', 'remove'],
			['leite', '2 l', 'add']
		]);
		// A heading that is gone: the items without a group.
		expect(rows[0]!.items.map((i) => [i.name, i.pending])).toEqual([
			['sal', undefined],
			['sal grosso', 'add']
		]);
		expect(new Set(rows.flatMap((g) => g.items.map((i) => i.index))).size).toBe(4);
		// The data from the server is not changed.
		expect(groups[1]!.items).toHaveLength(1);
	});

	it('a remove of a line whose text changed marks nothing', () => {
		const q = enqueuePantryOp([], { op: 'remove', line: { index: 3, text: '- arroz' } })!;
		expect(applyPantryQueue({ groups }, q).flatMap((g) => g.items).filter((i) => i.pending)).toEqual([]);
	});

	it('queues "Add to pantry" once per key and removes entries by id', () => {
		let q = enqueuePantryAdd([], 'leite', 'leite', ids());
		q = enqueuePantryAdd(q, 'leite', 'leite', ids());
		expect(q).toHaveLength(1);
		const id = (q[0] as { id: string }).id;
		expect(removePantryEntry(q, id)).toEqual([]);
	});
});

function pantryItem(amount: string, name: string): string {
	return `*${amount}* ${name}`;
}

describe('queue v4 (#136)', () => {
	const add1 = enqueuePlanOp([], add(idA))![0] as PendingPlanOp;
	const rm: PendingPantryOp = { kind: 'pantryOp', id: idB, op: { op: 'remove', line: { index: 3, text: '- x' } } };
	const pa = enqueuePantryAdd([], 'leite', 'Leite', ids())[0]!;
	const pAdd = enqueuePantryOp([], { op: 'add', group: null, item: 'sal', requestId: idC })![0]!;

	it('stores and reads the new kinds, and drops a malformed one', () => {
		const q: PendingOp[] = [add1, rm, pa, pAdd, { key: 'a', checked: true }, { text: 'leite', requestId: idB }];
		expect(parseQueue(JSON.stringify(q))).toEqual(q);
		const bad = [
			{ kind: 'planOp', id: idA, op: { op: 'removeMealType', id: 1 } },
			{ kind: 'planOp', id: idA, op: { op: 'setScale', id: 0, scale: 1 } },
			{ kind: 'planOp', id: idB, op: add(idC) },
			{ kind: 'planOp', id: 'short', op: { op: 'removeEntry', id: 1 } },
			{ kind: 'pantryOp', id: idA, op: { op: 'set', line: { index: 1, text: 'x' }, item: 'y' } },
			{ kind: 'pantryOp', id: idA, op: { op: 'add', group: null, item: 'x', requestId: idB } },
			{ kind: 'listPantry', id: idA, key: '', name: 'x' }
		];
		expect(parseQueue(JSON.stringify(bad))).toEqual([]);
	});

	it('does not read an add as a check, nor a pantry add as a typed item', () => {
		const q = parseQueue(JSON.stringify([add1, pAdd, pa]));
		expect(q).toHaveLength(3);
		expect(writeQueue(null, q)).toBe(false);
	});

	it('removes sent entries; a coalesced entry changed meanwhile stays', () => {
		const a = enqueuePlanOp([], { op: 'setScale', id: 5, scale: 2 }, ids())!;
		const sent = a[0]!;
		const changed: PendingOp = { ...(sent as PendingPlanOp), op: { op: 'setScale', id: 5, scale: 3 } };
		expect(removeSent([changed], [sent])).toEqual([changed]);
		expect(removeSent(a, [sent])).toEqual([]);
	});

	it('keeps list ops stored while the list is off, but always sends plan changes and pantry lines', () => {
		const q: PendingOp[] = [add1, rm, pa, { key: 'a', checked: true }];
		expect(sendableOps(q, { list: true })).toEqual(q);
		expect(sendableOps(q, { list: false })).toEqual([add1, rm]);
	});

	describe('sending', () => {
		const calls: { url: string; body: unknown }[] = [];
		function fakeFetch(status = 200, body: unknown = {}, code?: string): typeof fetch {
			calls.length = 0;
			return (async (input: string | URL | Request, init?: RequestInit) => {
				calls.push({ url: String(input), body: JSON.parse(String(init?.body)) });
				const payload = status === 200 ? body : { message: 'no', ...(code ? { code } : {}) };
				return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
			}) as typeof fetch;
		}

		it('sends plan changes to /api/plan, pantry lines to /api/pantry and "Add to pantry" to /api/list', async () => {
			const fetcher = fakeFetch(200, { revision: 1 });
			for (const op of [add1, rm, pAdd]) expect(await sendPendingOp(op, fetcher)).toBeNull();
			expect(await sendPendingOp(pa, fetcher)).toEqual({ revision: 1 });
			expect(calls).toEqual([
				{ url: '/api/plan', body: add(idA) },
				{ url: '/api/pantry', body: rm.op },
				{ url: '/api/pantry', body: { op: 'add', group: null, item: 'sal', requestId: idC } },
				{ url: '/api/list', body: { op: 'pantryAdd', key: 'leite' } }
			]);
		});

		it('drops refused ops (404, 409, 422, a read-only 403) and keeps the rest of the queue moving', async () => {
			for (const [status, code] of [[404, 'mealGone'], [404, 'featureOff'], [409, 'conflict'], [422, undefined], [403, 'readOnlyUser']] as const) {
				const result = await flushQueue([add1, rm], (op) => sendPendingOp(op, fakeFetch(status, {}, code)));
				expect(result.refused).toEqual([add1, rm]);
				expect(result.offline).toBe(false);
			}
		});

		it('keeps the queue on a login page 403, a 5xx or no answer, and stops there', async () => {
			for (const status of [403, 500, 502]) {
				const result = await flushQueue([add1, rm], (op) => sendPendingOp(op, fakeFetch(status)));
				expect(result).toEqual({ done: [], list: null, refused: [], offline: true });
				expect(calls).toHaveLength(1);
			}
			const down = (async () => {
				throw new TypeError('Failed to fetch');
			}) as typeof fetch;
			const err = await sendPendingOp(add1, down).catch((e: unknown) => e);
			expect(err).toBeInstanceOf(ListRequestError);
			expect((err as ListRequestError).status).toBe(0);
		});
	});

	it('exclusive runs one task at a time, in order', async () => {
		const log: string[] = [];
		let release!: () => void;
		const first = exclusive(async () => {
			log.push('a start');
			await new Promise<void>((r) => (release = r));
			log.push('a end');
		});
		const second = exclusive(async () => void log.push('b'));
		await Promise.resolve();
		expect(log).toEqual(['a start']);
		release();
		await Promise.all([first, second]);
		expect(log).toEqual(['a start', 'a end', 'b']);
		await expect(exclusive(async () => Promise.reject(new Error('x')))).rejects.toThrow('x');
		await expect(exclusive(async () => 1)).resolves.toBe(1);
	});

	it('keeps the storage shape of writeQueue', () => {
		const data = new Map<string, string>();
		const storage: QueueStorage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
		writeQueue(storage, [add1, rm]);
		expect(JSON.parse(data.get('dishdown.list.queue.v4')!)).toEqual([add1, rm]);
	});
});
