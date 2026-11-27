import { describe, expect, it } from 'vitest';
import { readViewMode, VIEW_MODE_KEY, writeViewMode } from './recipe-view-mode.ts';

function memoryStorage(initial: Record<string, string> = {}): Storage {
	const data = new Map(Object.entries(initial));
	return {
		get length() {
			return data.size;
		},
		clear: () => data.clear(),
		getItem: (k) => data.get(k) ?? null,
		key: (i) => [...data.keys()][i] ?? null,
		removeItem: (k) => void data.delete(k),
		setItem: (k, v) => void data.set(k, String(v))
	};
}

const throwing: Storage = new Proxy({} as Storage, {
	get() {
		throw new Error('blocked');
	}
});

describe('recipe view mode', () => {
	it('uses the documented key', () => {
		expect(VIEW_MODE_KEY).toBe('dishdown.recipes.view.v1');
	});

	it('reads list and grid', () => {
		expect(readViewMode(memoryStorage({ [VIEW_MODE_KEY]: 'list' }))).toBe('list');
		expect(readViewMode(memoryStorage({ [VIEW_MODE_KEY]: 'grid' }))).toBe('grid');
	});

	it('falls back to grid for a missing or unknown value', () => {
		expect(readViewMode(memoryStorage())).toBe('grid');
		expect(readViewMode(memoryStorage({ [VIEW_MODE_KEY]: 'table' }))).toBe('grid');
		expect(readViewMode(memoryStorage({ [VIEW_MODE_KEY]: '' }))).toBe('grid');
	});

	it('falls back to grid without storage or when storage throws', () => {
		expect(readViewMode(null)).toBe('grid');
		expect(readViewMode(throwing)).toBe('grid');
	});

	it('writes the mode and does not throw when storage does', () => {
		const storage = memoryStorage();
		writeViewMode('list', storage);
		expect(storage.getItem(VIEW_MODE_KEY)).toBe('list');
		expect(() => writeViewMode('list', throwing)).not.toThrow();
		expect(() => writeViewMode('grid', null)).not.toThrow();
	});
});
