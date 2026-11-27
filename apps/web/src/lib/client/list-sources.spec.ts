import { describe, expect, it } from 'vitest';
import { sourceText } from './list-sources.ts';

describe('sourceText', () => {
	it('names a recipe once when it is planned on two days', () => {
		const sources = [
			{ kind: 'recipe', label: 'Weeknight Chicken Curry' },
			{ kind: 'recipe', label: 'Weeknight Chicken Curry' }
		] as const;
		expect(sourceText(sources, 'added by hand')).toBe('Weeknight Chicken Curry');
	});

	it('keeps first-seen order and names manual items once', () => {
		const sources = [
			{ kind: 'recipe', label: 'Sopa de legumes' },
			{ kind: 'manual', label: '' },
			{ kind: 'recipe', label: 'Arroz de tomate com ovo' },
			{ kind: 'recipe', label: 'Sopa de legumes' },
			{ kind: 'manual', label: '' }
		] as const;
		expect(sourceText(sources, 'added by hand')).toBe('Sopa de legumes · added by hand · Arroz de tomate com ovo');
	});

	it('is empty without sources', () => {
		expect(sourceText([], 'added by hand')).toBe('');
	});
});
