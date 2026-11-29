import { describe, expect, it } from 'vitest';
import type { GroceryItem, GroceryListData } from '#lib/grocery-types.ts';
import { ListRequestError } from './grocery-client.ts';
import {
	QUEUE_STORAGE_KEY,
	applyPending,
	enqueueCheck,
	flushQueue,
	parseQueue,
	readQueue,
	removeSent,
	singleFlight,
	writeQueue,
	type PendingCheck,
	type QueueStorage
} from './list-queue.ts';

function item(key: string, checked = false): GroceryItem {
	return { key, name: key, unit: '', quantity: 1, category: 'Outros', sources: [], checked, checkedBy: checked ? 'ana' : null };
}

const list: GroceryListData = { locale: 'pt-PT', items: [item('a'), item('b', true), item('c')], recipes: [], plan: { meals: 0, from: null, to: null }, recipeSlugs: {}, revision: 3 };

function memoryStorage(): QueueStorage & { data: Map<string, string> } {
	const data = new Map<string, string>();
	return {
		data,
		getItem: (k) => data.get(k) ?? null,
		setItem: (k, v) => void data.set(k, v),
		removeItem: (k) => void data.delete(k)
	};
}

describe('list-queue', () => {
	it('keeps only the last check per key, in the order of the last change', () => {
		let q: PendingCheck[] = [];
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
		const result = await flushQueue(queue, async (check) => {
			sent.push(check.key);
			if (check.key === 'bad') throw new ListRequestError('Unknown key', 400);
			if (check.key === 'c') throw new ListRequestError('No connection', 0);
			return { ...list, revision: sent.length };
		});
		expect(sent).toEqual(['a', 'bad', 'c']);
		expect(result.done.map((c) => c.key)).toEqual(['a', 'bad']);
		expect(result.refused).toBe(1);
		expect(result.offline).toBe(true);
		expect(result.list?.revision).toBe(1);
	});

	it('treats a server error as a reason to retry later', async () => {
		const result = await flushQueue([{ key: 'a', checked: true }], async () => {
			throw new ListRequestError('Internal error', 500);
		});
		expect(result).toEqual({ done: [], list: null, refused: 0, offline: true });
	});

	it('drops a check only for 400, 404, 409 and 422; other statuses keep the queue', async () => {
		for (const status of [400, 404, 409, 422]) {
			const result = await flushQueue([{ key: 'a', checked: true }], async () => {
				throw new ListRequestError('Refused', status);
			});
			expect(result, String(status)).toEqual({ done: [{ key: 'a', checked: true }], list: null, refused: 1, offline: false });
		}
		// A login page, a timeout, a proxy limit and a rate limit say nothing about the check.
		for (const status of [401, 403, 408, 413, 429, 502]) {
			const result = await flushQueue([{ key: 'a', checked: true }], async () => {
				throw new ListRequestError('Not now', status);
			});
			expect(result, String(status)).toEqual({ done: [], list: null, refused: 0, offline: true });
		}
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
