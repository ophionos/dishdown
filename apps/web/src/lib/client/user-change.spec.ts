import { describe, expect, it } from 'vitest';
import { LEGACY_QUEUE_STORAGE_KEY, QUEUE_STORAGE_KEY, V2_QUEUE_STORAGE_KEY } from './list-queue.ts';
import { noteUser, ROLE_STORAGE_KEY, USER_STORAGE_KEY } from './user-change.ts';

function memoryStorage(init: Record<string, string> = {}) {
	const data = new Map(Object.entries(init));
	return {
		data,
		getItem: (k: string) => data.get(k) ?? null,
		setItem: (k: string, v: string) => void data.set(k, v),
		removeItem: (k: string) => void data.delete(k)
	};
}

function memoryCaches(names: string[]) {
	const live = new Set(names);
	return {
		live,
		keys: async () => [...live],
		delete: async (name: string) => live.delete(name)
	};
}

const ALL_CACHES = ['dishdown-shell-1', 'dishdown-pages-1', 'dishdown-pages-0', 'dishdown-images'];

describe('noteUser', () => {
	it('does nothing when the user is the one seen before', async () => {
		const storage = memoryStorage({ [USER_STORAGE_KEY]: JSON.stringify('ana'), [QUEUE_STORAGE_KEY]: '[]' });
		const caches = memoryCaches(ALL_CACHES);
		const result = noteUser('ana', { storage, caches });
		await result.done;
		expect(result.changed).toBe(false);
		expect(storage.data.has(QUEUE_STORAGE_KEY)).toBe(true);
		expect([...caches.live]).toEqual(ALL_CACHES);
	});

	it('clears the queue at once and the page caches when the user changes', async () => {
		const storage = memoryStorage({
			[USER_STORAGE_KEY]: JSON.stringify('ana'),
			[QUEUE_STORAGE_KEY]: '[{"key":"x","checked":true}]',
			[V2_QUEUE_STORAGE_KEY]: '[{"key":"z","checked":true}]',
			[LEGACY_QUEUE_STORAGE_KEY]: '[{"key":"y","checked":true}]'
		});
		const caches = memoryCaches(ALL_CACHES);
		const result = noteUser('rui', { storage, caches });
		// Synchronous: the list page and the layout may send the queue right after the layout starts.
		expect(storage.data.has(QUEUE_STORAGE_KEY)).toBe(false);
		expect(storage.data.has(V2_QUEUE_STORAGE_KEY)).toBe(false);
		expect(storage.data.has(LEGACY_QUEUE_STORAGE_KEY)).toBe(false);
		expect(storage.data.get(USER_STORAGE_KEY)).toBe(JSON.stringify('rui'));
		await result.done;
		expect(result.changed).toBe(true);
		expect([...caches.live]).toEqual(['dishdown-shell-1', 'dishdown-images']);
	});

	it('treats a change of role as a change of user (#139)', async () => {
		// basic mode: both passwords have no user id.
		const storage = memoryStorage({ [USER_STORAGE_KEY]: 'null', [QUEUE_STORAGE_KEY]: '[{"text":"x","requestId":"r"}]' });
		expect(noteUser(null, { storage, caches: null }, 'full').changed).toBe(false);
		expect(storage.data.has(QUEUE_STORAGE_KEY)).toBe(true);
		expect(noteUser(null, { storage, caches: null }, 'read-only').changed).toBe(true);
		expect(storage.data.has(QUEUE_STORAGE_KEY)).toBe(false);
		expect(storage.data.get(ROLE_STORAGE_KEY)).toBe('read-only');
		expect(noteUser(null, { storage, caches: null }, 'read-only').changed).toBe(false);
		expect(noteUser(null, { storage, caches: null }).changed).toBe(true);
		expect(storage.data.has(ROLE_STORAGE_KEY)).toBe(false);
	});

	it('treats a change between a user and no user as a change', async () => {
		const storage = memoryStorage({ [USER_STORAGE_KEY]: JSON.stringify('ana') });
		expect(noteUser(null, { storage, caches: null }).changed).toBe(true);
		expect(storage.data.get(USER_STORAGE_KEY)).toBe('null');
		expect(noteUser('ana', { storage, caches: null }).changed).toBe(true);
	});

	it('on a device that never saw a user, clears only for a signed-in user', () => {
		expect(noteUser(null, { storage: memoryStorage(), caches: null }).changed).toBe(false);
		expect(noteUser('ana', { storage: memoryStorage(), caches: null }).changed).toBe(true);
	});

	it('reads a damaged saved value as "no user seen"', () => {
		const storage = memoryStorage({ [USER_STORAGE_KEY]: '{bad' });
		expect(noteUser(null, { storage, caches: null }).changed).toBe(false);
		expect(storage.data.get(USER_STORAGE_KEY)).toBe('null');
	});

	it('works without storage or caches, and survives throwing ones', async () => {
		expect(noteUser('ana', { storage: null, caches: null }).changed).toBe(false);
		const throwing = {
			getItem: () => {
				throw new Error('blocked');
			},
			setItem: () => {
				throw new Error('blocked');
			},
			removeItem: () => {
				throw new Error('blocked');
			}
		};
		const failingCaches = {
			keys: async () => {
				throw new Error('no caches');
			},
			delete: async () => false
		};
		const result = noteUser('ana', { storage: throwing, caches: failingCaches });
		await expect(result.done).resolves.toBeUndefined();
	});
});
