import { describe, expect, it } from 'vitest';
import type { ExtractedRecipe } from '@dishdown/core';
import { HANDOFF_KEY, parseHandoff, stashHandoff, takeHandoff } from './import-handoff.ts';

const RECIPE: ExtractedRecipe = {
	title: 'Bolo',
	description: '',
	heroImage: 'images/imported/bolo-1234abcd.jpg',
	servings: null,
	prepTime: null,
	cookTime: null,
	totalTime: null,
	ingredientGroups: [{ name: null, items: ['1 ovo'] }],
	instructionGroups: [],
	notesGroups: [],
	sourceUrl: '',
	calories: null,
	protein: null,
	fat: null,
	carbs: null
};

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
		setItem: (k, v) => void data.set(k, v)
	};
}

describe('import handoff', () => {
	it('gives the recipe back once and removes the key', () => {
		const s = memoryStorage();
		expect(stashHandoff(s, RECIPE)).toBe(true);
		expect(s.getItem(HANDOFF_KEY)).not.toBeNull();
		expect(takeHandoff(s)).toEqual(RECIPE);
		expect(s.getItem(HANDOFF_KEY)).toBeNull();
		expect(takeHandoff(s)).toBeNull();
	});

	it('ignores malformed data, and still removes it', () => {
		for (const raw of ['{nope', '[]', '{"recipe":{"title":5}}', '{"recipe":{"title":"x"}}']) {
			const s = memoryStorage({ [HANDOFF_KEY]: raw });
			expect(takeHandoff(s)).toBeNull();
			expect(s.getItem(HANDOFF_KEY)).toBeNull();
		}
		expect(parseHandoff(null)).toBeNull();
	});

	it('survives storage that throws', () => {
		const broken = {
			getItem: () => {
				throw new Error('blocked');
			},
			setItem: () => {
				throw new Error('blocked');
			},
			removeItem: () => {
				throw new Error('blocked');
			}
		} as unknown as Storage;
		expect(stashHandoff(broken, RECIPE)).toBe(false);
		expect(takeHandoff(broken)).toBeNull();
	});
});
