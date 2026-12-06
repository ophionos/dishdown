import { describe, expect, it } from 'vitest';
import type { GroceryItem, GroceryListData, ListItem } from '#lib/grocery-types.ts';
import { ListRequestError } from './grocery-client.ts';
import {
	LEGACY_QUEUE_STORAGE_KEY,
	QUEUE_STORAGE_KEY,
	QUEUE_STORAGE_KEYS,
	V2_QUEUE_STORAGE_KEY,
	V3_QUEUE_STORAGE_KEY,
	applyPending,
	currentQueue,
	enqueueAdd,
	enqueueCheck,
	enqueuePlanRange,
	enqueueRecipe,
	flushQueue,
	parseQueue,
	pendingAdds,
	pendingChecks,
	pendingPlanRanges,
	pendingRecipes,
	readQueue,
	removePending,
	removeSent,
	sendPendingOp,
	singleFlight,
	writeQueue,
	type PendingOp,
	type PendingPlanRange,
	type PendingRecipe,
	type QueueStorage
} from './list-queue.ts';
import { enqueuePlanOp } from './plan-queue.ts';

function item(key: string, checked = false): ListItem {
	return { key, name: key, unit: '', quantity: 1, category: 'Outros', sources: [], checked, checkedBy: checked ? 'ana' : null, shop: null };
}

const list: GroceryListData = { locale: 'pt-PT', items: [item('a'), item('b', true), item('c')], recipes: [], plan: { meals: 0, from: null, to: null }, recipeSlugs: {}, aisles: [], shops: [], aisleShops: {}, densities: {}, revision: 3 };

function memoryStorage(): QueueStorage & { data: Map<string, string> } {
	const data = new Map<string, string>();
	return {
		data,
		getItem: (k) => data.get(k) ?? null,
		setItem: (k, v) => void data.set(k, v),
		removeItem: (k) => void data.delete(k)
	};
}

describe('currentQueue (#186)', () => {
	const range: PendingPlanRange = { kind: 'plan', id: 'a'.repeat(32), from: '2026-12-06', to: '2026-12-06' };

	it('keeps a range stored since the page read the queue, when a plan change is queued', () => {
		const storage = memoryStorage();
		// The page read the queue at mount: empty.
		const pageCopy: PendingOp[] = readQueue(storage);
		// "Add to list" offline stores the range; the page's copy does not have it.
		writeQueue(storage, enqueuePlanRange(readQueue(storage), range));
		const op = { op: 'addEntry', date: '2026-12-06', mealTypeId: 2, slug: 'salada', label: null, scale: 1, requestId: 'b'.repeat(32) } as const;
		// Before #186 the page queued from its copy and the range was gone.
		expect(enqueuePlanOp(pageCopy, op)!.some((p) => 'kind' in p && p.kind === 'plan')).toBe(false);
		writeQueue(storage, enqueuePlanOp(currentQueue(storage, pageCopy), op)!);
		expect(readQueue(storage).map((p) => ('kind' in p ? p.kind : 'check'))).toEqual(['plan', 'planOp']);
	});

	it("answers the page's copy when there is no storage or it cannot be read", () => {
		const copy: PendingOp[] = [range];
		expect(currentQueue(null, copy)).toEqual(copy);
		const broken: QueueStorage = {
			getItem: () => {
				throw new Error('blocked');
			},
			setItem: () => undefined,
			removeItem: () => undefined
		};
		expect(currentQueue(broken, copy)).toEqual(copy);
		expect(readQueue(broken)).toEqual([]);
	});
});

describe('list-queue', () => {
	it('keeps only the last check per key, in the order of the last change', () => {
		let q: PendingOp[] = [];
		q = enqueueCheck(q, 'a', true);
		q = enqueueCheck(q, 'b', false);
		q = enqueueCheck(q, 'a', false);
		expect(q).toEqual([
			{ key: 'b', checked: false },
			{ key: 'a', checked: false }
		]);
	});

	it('removes sent checks but keeps a key changed again during the flush', () => {
		const sent = [
			{ key: 'a', checked: true },
			{ key: 'b', checked: true }
		];
		const now = [{ key: 'a', checked: true }, { key: 'b', checked: false }, { key: 'c', checked: true }];
		expect(removeSent(now, sent)).toEqual([
			{ key: 'b', checked: false },
			{ key: 'c', checked: true }
		]);
	});

	it('applies the queue over the server list and ignores keys that left the list', () => {
		const shown = applyPending(list, [
			{ key: 'a', checked: true },
			{ key: 'b', checked: false },
			{ key: 'gone', checked: true }
		]);
		expect(shown.items.map((i) => [i.key, i.checked])).toEqual([
			['a', true],
			['b', false],
			['c', false]
		]);
		expect(list.items[0]!.checked).toBe(false);
		expect(applyPending(list, [])).toBe(list);
	});

	it('reads a stored queue and drops malformed entries', () => {
		expect(parseQueue(null)).toEqual([]);
		expect(parseQueue('not json')).toEqual([]);
		expect(parseQueue('{"key":"a"}')).toEqual([]);
		expect(
			parseQueue(
				JSON.stringify([
					{ key: 'a', checked: true },
					{ key: '', checked: true },
					{ key: 'b', checked: 'yes' },
					null,
					{ key: 'a', checked: false }
				])
			)
		).toEqual([{ key: 'a', checked: false }]);
	});

	it('round-trips through storage and removes the entry when empty', () => {
		const storage = memoryStorage();
		expect(writeQueue(storage, [{ key: 'a', checked: true }])).toBe(true);
		expect(readQueue(storage)).toEqual([{ key: 'a', checked: true }]);
		writeQueue(storage, []);
		expect(storage.data.has(QUEUE_STORAGE_KEY)).toBe(false);
		expect(writeQueue(null, [])).toBe(false);
		expect(readQueue(null)).toEqual([]);
	});

	it('does not throw when storage is blocked', () => {
		const blocked: QueueStorage = {
			getItem: () => {
				throw new Error('SecurityError');
			},
			setItem: () => {
				throw new Error('QuotaExceededError');
			},
			removeItem: () => {
				throw new Error('SecurityError');
			}
		};
		expect(readQueue(blocked)).toEqual([]);
		expect(writeQueue(blocked, [{ key: 'a', checked: true }])).toBe(false);
	});

	it('sends in order, drops refused checks and stops at a connection failure', async () => {
		const queue = [
			{ key: 'a', checked: true },
			{ key: 'bad', checked: true },
			{ key: 'c', checked: true },
			{ key: 'd', checked: true }
		];
		const sent: string[] = [];
		const result = await flushQueue(queue, async (op) => {
			const key = 'key' in op ? op.key : '';
			sent.push(key);
			if (key === 'bad') throw new ListRequestError('Unknown key', 400);
			if (key === 'c') throw new ListRequestError('No connection', 0);
			return { ...list, revision: sent.length };
		});
		expect(sent).toEqual(['a', 'bad', 'c']);
		expect(result.done).toEqual([queue[0], queue[1]]);
		expect(result.refused).toEqual([queue[1]]);
		expect(result.offline).toBe(true);
		expect(result.list?.revision).toBe(1);
	});

	it('treats a server error as a reason to retry later', async () => {
		const result = await flushQueue([{ key: 'a', checked: true }], async () => {
			throw new ListRequestError('Internal error', 500);
		});
		expect(result).toEqual({ done: [], list: null, refused: [], offline: true });
	});

	it('drops a check only for 400, 404, 409 and 422; other statuses keep the queue', async () => {
		for (const status of [400, 404, 409, 422]) {
			const result = await flushQueue([{ key: 'a', checked: true }], async () => {
				throw new ListRequestError('Refused', status);
			});
			expect(result, String(status)).toEqual({
				done: [{ key: 'a', checked: true }],
				list: null,
				refused: [{ key: 'a', checked: true }],
				offline: false
			});
		}
		// A login page, a timeout, a proxy limit and a rate limit say nothing about the check.
		for (const status of [401, 403, 408, 413, 429, 502]) {
			const result = await flushQueue([{ key: 'a', checked: true }], async () => {
				throw new ListRequestError('Not now', status);
			});
			expect(result, String(status)).toEqual({ done: [], list: null, refused: [], offline: true });
		}
	});

	it('drops an op that a read-only sign-in may not send (403 readOnlyUser, #139)', async () => {
		const add = { text: 'leite', requestId: 'r-1' };
		const result = await flushQueue([add, { key: 'a', checked: true }], async (op) => {
			if ('text' in op) throw new ListRequestError('Read-only', 403, 'readOnlyUser');
			return null;
		});
		expect(result).toEqual({ done: [add, { key: 'a', checked: true }], list: null, refused: [add], offline: false });
	});

	describe('adds (#112)', () => {
		const idA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
		const idB = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

		it('queues adds in order with checks, and the same request id only once', () => {
			let q: PendingOp[] = [];
			q = enqueueAdd(q, '2 kg batatas', idA);
			q = enqueueCheck(q, 'a', true);
			q = enqueueAdd(q, 'leite', idB);
			q = enqueueAdd(q, '2 kg batatas', idA);
			expect(q).toEqual([
				{ text: '2 kg batatas', requestId: idA },
				{ key: 'a', checked: true },
				{ text: 'leite', requestId: idB }
			]);
			expect(pendingAdds(q)).toEqual([
				{ text: '2 kg batatas', requestId: idA },
				{ text: 'leite', requestId: idB }
			]);
			expect(pendingChecks(q)).toEqual([{ key: 'a', checked: true }]);
		});

		it('removes sent adds by request id and keeps the others', () => {
			const q: PendingOp[] = [
				{ text: 'leite', requestId: idA },
				{ key: 'a', checked: true },
				{ text: 'pão', requestId: idB }
			];
			expect(removeSent(q, [{ text: 'leite', requestId: idA }, { key: 'a', checked: true }])).toEqual([
				{ text: 'pão', requestId: idB }
			]);
		});

		it('does not apply adds to the server list', () => {
			expect(applyPending(list, [{ text: 'leite', requestId: idA }])).toBe(list);
		});

		it('reads stored adds and drops malformed ones', () => {
			expect(
				parseQueue(
					JSON.stringify([
						{ text: 'leite', requestId: idA },
						{ text: '', requestId: idB },
						{ text: '   ', requestId: idB },
						{ text: 'pão', requestId: 'short' },
						{ text: 'x'.repeat(501), requestId: idB },
						{ text: 7, requestId: idB },
						{ text: 'leite', requestId: idA }
					])
				)
			).toEqual([{ text: 'leite', requestId: idA }]);
		});

		it('stores under a new key, and reads and removes a queue under the old one', () => {
			const storage = memoryStorage();
			storage.data.set(LEGACY_QUEUE_STORAGE_KEY, JSON.stringify([{ key: 'a', checked: true }]));
			expect(readQueue(storage)).toEqual([{ key: 'a', checked: true }]);
			writeQueue(storage, [{ key: 'a', checked: true }, { text: 'leite', requestId: idA }]);
			expect(storage.data.has(LEGACY_QUEUE_STORAGE_KEY)).toBe(false);
			expect(JSON.parse(storage.data.get(QUEUE_STORAGE_KEY)!)).toEqual([
				{ key: 'a', checked: true },
				{ text: 'leite', requestId: idA }
			]);
			// The new key wins over an old one that another (older) tab wrote again.
			storage.data.set(LEGACY_QUEUE_STORAGE_KEY, JSON.stringify([{ key: 'z', checked: true }]));
			expect(readQueue(storage)).toEqual([
				{ key: 'a', checked: true },
				{ text: 'leite', requestId: idA }
			]);
			expect(QUEUE_STORAGE_KEY).not.toBe(LEGACY_QUEUE_STORAGE_KEY);
		});

		it('sends adds and checks in order, and reports refused adds apart', async () => {
			const queue: PendingOp[] = [
				{ text: 'leite', requestId: idA },
				{ key: 'bad', checked: true },
				{ text: 'pão', requestId: idB }
			];
			const sent: PendingOp[] = [];
			const result = await flushQueue(queue, async (op) => {
				sent.push(op);
				if ('key' in op) throw new ListRequestError('Unknown key', 400);
				if ('text' in op && op.text === 'pão') throw new ListRequestError('Bad text', 422);
				return { ...list, revision: 9 };
			});
			expect(sent).toEqual(queue);
			expect(result.done).toEqual(queue);
			expect(result.refused).toEqual([
				{ key: 'bad', checked: true },
				{ text: 'pão', requestId: idB }
			]);
			expect(result.list?.revision).toBe(9);
			expect(result.offline).toBe(false);
		});
	});

	describe('recipe adds and planned ranges (#135)', () => {
		const idA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
		const idB = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
		const idC = 'cccccccccccccccccccccccccccccccc';
		const soup: PendingRecipe = { kind: 'recipe', id: idA, slug: 'sopa', title: 'Sopa', scale: 1, keys: ['batata', 'cebola'] };
		const range: PendingPlanRange = { kind: 'plan', id: idC, from: '2026-12-07', to: '2026-12-09' };

		it('keeps one entry per recipe: a later one replaces the earlier and moves to the end', () => {
			let q: PendingOp[] = [];
			q = enqueueRecipe(q, soup);
			q = enqueueCheck(q, 'a', true);
			q = enqueueRecipe(q, { kind: 'recipe', id: idB, slug: 'bolo', title: 'Bolo', scale: 2, keys: ['ovo'] });
			q = enqueueRecipe(q, { ...soup, id: idC, scale: 2, keys: ['batata'] });
			expect(q).toEqual([
				{ key: 'a', checked: true },
				{ kind: 'recipe', id: idB, slug: 'bolo', title: 'Bolo', scale: 2, keys: ['ovo'] },
				{ ...soup, id: idC, scale: 2, keys: ['batata'] }
			]);
			expect(pendingRecipes(q).map((r) => r.slug)).toEqual(['bolo', 'sopa']);
			expect(pendingChecks(q)).toEqual([{ key: 'a', checked: true }]);
			expect(pendingAdds(q)).toEqual([]);
		});

		it('queues a planned range once per id', () => {
			let q: PendingOp[] = [];
			q = enqueuePlanRange(q, range);
			q = enqueuePlanRange(q, range);
			expect(q).toEqual([range]);
			q = enqueuePlanRange(q, { ...range, id: idB });
			expect(pendingPlanRanges(q)).toEqual([range, { ...range, id: idB }]);
		});

		it('reads stored recipe and plan entries and drops malformed ones', () => {
			const stored = [
				soup,
				range,
				{ ...soup, slug: 'zero', scale: 0 },
				{ ...soup, slug: 'nan', scale: null },
				{ ...soup, slug: 'neg', scale: -1 },
				{ ...soup, slug: 'str', scale: '2' },
				{ ...soup, slug: 'keys', keys: [1, 2] },
				{ ...soup, slug: 'nokeys', keys: 'batata' },
				{ ...soup, slug: 'empty', keys: [] },
				{ ...soup, slug: '' },
				{ ...soup, slug: 'notitle', title: 7 },
				{ ...soup, slug: 'badid', id: 'short' },
				{ kind: 'recipe', id: idB, title: 'Sem slug', scale: 1, keys: ['x'] },
				{ ...range, from: '2026-13-01' },
				{ ...range, to: '7 Dec' },
				{ ...range, from: '2026-12-10' },
				{ ...range, id: 'short' },
				{ kind: 'other', id: idB }
			];
			expect(parseQueue(JSON.stringify(stored))).toEqual([soup, range]);
			// NaN is stored as null by JSON; a parsed NaN is refused too.
			expect(parseQueue('[{"kind":"recipe","id":"' + idA + '","slug":"s","title":"S","scale":1e999,"keys":["x"]}]')).toEqual([]);
		});

		it('keeps the stored shape of checks and adds next to the new kinds', () => {
			const q: PendingOp[] = [{ key: 'a', checked: true }, { text: 'leite', requestId: idB }, soup, range];
			expect(JSON.parse(JSON.stringify(q))).toEqual(parseQueue(JSON.stringify(q)));
		});

		it('reads v4 first, then v3, v2 and v1, and removes every older key on write (#136)', () => {
			const storage = memoryStorage();
			storage.data.set(LEGACY_QUEUE_STORAGE_KEY, JSON.stringify([{ key: 'v1', checked: true }]));
			expect(readQueue(storage)).toEqual([{ key: 'v1', checked: true }]);
			storage.data.set(V2_QUEUE_STORAGE_KEY, JSON.stringify([{ key: 'v2', checked: true }]));
			expect(readQueue(storage)).toEqual([{ key: 'v2', checked: true }]);
			storage.data.set(V3_QUEUE_STORAGE_KEY, JSON.stringify([soup]));
			expect(readQueue(storage)).toEqual([soup]);
			storage.data.set(QUEUE_STORAGE_KEY, JSON.stringify([range]));
			expect(readQueue(storage)).toEqual([range]);
			writeQueue(storage, [soup, range]);
			expect(storage.data.has(V3_QUEUE_STORAGE_KEY)).toBe(false);
			expect(storage.data.has(V2_QUEUE_STORAGE_KEY)).toBe(false);
			expect(storage.data.has(LEGACY_QUEUE_STORAGE_KEY)).toBe(false);
			expect(JSON.parse(storage.data.get(QUEUE_STORAGE_KEY)!)).toEqual([soup, range]);
			expect(QUEUE_STORAGE_KEY).toBe('dishdown.list.queue.v4');
			expect(QUEUE_STORAGE_KEYS).toEqual([QUEUE_STORAGE_KEY, V3_QUEUE_STORAGE_KEY, V2_QUEUE_STORAGE_KEY, LEGACY_QUEUE_STORAGE_KEY]);
		});

		it('removes sent recipe and plan entries by id', () => {
			const newer = { ...soup, id: idB, scale: 3 };
			const q: PendingOp[] = [newer, range, { key: 'a', checked: true }];
			// The recipe was queued again during the send (a new id): the newer entry stays.
			expect(removeSent(q, [soup, range])).toEqual([newer, { key: 'a', checked: true }]);
			expect(removeSent(q, [newer])).toEqual([range, { key: 'a', checked: true }]);
		});

		it('removes one entry by its id (the Remove button)', () => {
			const q: PendingOp[] = [{ text: 'leite', requestId: idB }, soup, range, { key: 'a', checked: true }];
			expect(removePending(q, idA)).toEqual([{ text: 'leite', requestId: idB }, range, { key: 'a', checked: true }]);
			expect(removePending(q, idC)).toEqual([{ text: 'leite', requestId: idB }, soup, { key: 'a', checked: true }]);
			expect(removePending(q, idB)).toEqual([soup, range, { key: 'a', checked: true }]);
		});

		it('does not apply recipe or plan entries to the server list', () => {
			expect(applyPending(list, [soup, range])).toBe(list);
		});

		describe('sendPendingOp', () => {
			interface Call {
				url: string;
				body: unknown;
			}

			function fakeFetch(answer: (call: Call) => Response | Error): { calls: Call[]; fetcher: typeof fetch } {
				const calls: Call[] = [];
				const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
					const call = { url: String(input), body: JSON.parse(String(init?.body)) as unknown };
					calls.push(call);
					const r = answer(call);
					if (r instanceof Error) throw r;
					return r;
				}) as typeof fetch;
				return { calls, fetcher };
			}

			const json = (value: unknown, status = 200) =>
				new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

			it('sends each kind to its endpoint and op', async () => {
				const { calls, fetcher } = fakeFetch((c) => (c.url.startsWith('/api/plan') ? json({ from: '2026-12-07', days: [] }) : json(list)));
				const queue: PendingOp[] = [{ key: 'a', checked: true }, { text: 'leite', requestId: idB }, soup, range];
				for (const op of queue) await sendPendingOp(op, fetcher);
				expect(calls).toEqual([
					{ url: '/api/list', body: { op: 'check', key: 'a', checked: true } },
					{ url: '/api/list', body: { op: 'add', text: 'leite', requestId: idB } },
					{ url: '/api/list', body: { op: 'setRecipe', slug: 'sopa', scale: 1, keys: ['batata', 'cebola'] } },
					{ url: '/api/plan', body: { op: 'addToList', from: '2026-12-07', to: '2026-12-09' } }
				]);
			});

			it('takes the list only from list answers', async () => {
				const { fetcher } = fakeFetch((c) => (c.url.startsWith('/api/plan') ? json({ from: '2026-12-07', revision: 99 }) : json({ ...list, revision: 7 })));
				const result = await flushQueue([soup, range], (op) => sendPendingOp(op, fetcher));
				expect(result.done).toEqual([soup, range]);
				expect(result.list?.revision).toBe(7);
				const planOnly = await flushQueue([range], (op) => sendPendingOp(op, fetcher));
				expect(planOnly).toEqual({ done: [range], list: null, refused: [], offline: false });
			});

			it('drops a refused entry and stops at a connection failure', async () => {
				const { calls, fetcher } = fakeFetch((c) => {
					const body = c.body as { slug?: string };
					if (body.slug === 'gone') return json({ message: 'Not found' }, 404);
					if (c.url.startsWith('/api/plan')) return new TypeError('Failed to fetch');
					return json(list);
				});
				const gone: PendingRecipe = { ...soup, id: idB, slug: 'gone' };
				const result = await flushQueue([gone, range, soup], (op) => sendPendingOp(op, fetcher));
				expect(calls.map((c) => c.url)).toEqual(['/api/list', '/api/plan']);
				expect(result).toEqual({ done: [gone], list: null, refused: [gone], offline: true });
			});
		});
	});

	it('runs again after a run that finished without awaiting (the empty-queue case)', async () => {
		let runs = 0;
		const flush = singleFlight(async () => {
			runs++;
		});
		await flush();
		await flush();
		await flush();
		expect(runs).toBe(3);
	});

	it('shares one run between calls made while it is in progress', async () => {
		let runs = 0;
		let release!: () => void;
		const flush = singleFlight(async () => {
			runs++;
			await new Promise<void>((r) => (release = r));
		});
		const first = flush();
		const second = flush();
		expect(second).toBe(first);
		release();
		await first;
		expect(runs).toBe(1);
		const third = flush();
		expect(third).not.toBe(first);
		release();
		await third;
		expect(runs).toBe(2);
	});

	it('clears the slot when a run fails', async () => {
		let runs = 0;
		const flush = singleFlight(async () => {
			runs++;
			throw new Error('boom');
		});
		await expect(flush()).rejects.toThrow('boom');
		await expect(flush()).rejects.toThrow('boom');
		expect(runs).toBe(2);
	});
});
