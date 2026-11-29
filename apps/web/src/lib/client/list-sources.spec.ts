import { describe, expect, it } from 'vitest';
import { groupHref, sourceParts } from './list-sources.ts';

describe('sourceParts', () => {
	const slugs = { 'Sopa.md': 'sopa', 'Arroz.md': 'arroz' };

	it('names a recipe once when it is planned on two days', () => {
		const sources = [
			{ kind: 'recipe', label: 'Sopa', path: 'Sopa.md' },
			{ kind: 'recipe', label: 'Sopa', path: 'Sopa.md' }
		] as const;
		expect(sourceParts(sources, 'x', slugs)).toEqual([{ label: 'Sopa', href: '/recipes/sopa' }]);
	});

	it('links each recipe once, in first-seen order, and leaves the manual label plain', () => {
		const sources = [
			{ kind: 'recipe', label: 'Sopa de legumes', path: 'Sopa.md' },
			{ kind: 'manual', label: '' },
			{ kind: 'recipe', label: 'Arroz', path: 'Arroz.md' },
			{ kind: 'recipe', label: 'Sopa de legumes', path: 'Sopa.md' },
			{ kind: 'manual', label: '' }
		] as const;
		expect(sourceParts(sources, 'added by hand', slugs)).toEqual([
			{ label: 'Sopa de legumes', href: '/recipes/sopa' },
			{ label: 'added by hand', href: null },
			{ label: 'Arroz', href: '/recipes/arroz' }
		]);
	});

	it('has no link for a missing note or a source without a path', () => {
		const sources = [
			{ kind: 'recipe', label: 'Gone', path: 'Gone.md' },
			{ kind: 'recipe', label: 'Nopath' }
		] as const;
		expect(sourceParts(sources, 'x', slugs)).toEqual([
			{ label: 'Gone', href: null },
			{ label: 'Nopath', href: null }
		]);
	});

	it('uses a later source of the same label when the first has no slug', () => {
		const sources = [
			{ kind: 'recipe', label: 'Sopa de legumes', path: 'Old.md' },
			{ kind: 'recipe', label: 'Sopa de legumes', path: 'Sopa.md' }
		] as const;
		expect(sourceParts(sources, 'x', slugs)).toEqual([{ label: 'Sopa de legumes', href: '/recipes/sopa' }]);
	});

	it('is empty without sources', () => {
		expect(sourceParts([], 'x', slugs)).toEqual([]);
	});
});

describe('groupHref', () => {
	const slugs = { 'Sopa.md': 'sopa' };
	const item = (...sources: { label: string; path?: string }[]) => ({
		sources: sources.map((s) => ({ kind: 'recipe' as const, ...s }))
	});

	it('returns the href of the first source with that label that has a slug', () => {
		const items = [item({ label: 'Arroz', path: 'Arroz.md' }), item({ label: 'Sopa', path: 'Old.md' }, { label: 'Sopa', path: 'Sopa.md' })];
		expect(groupHref('Sopa', items, slugs)).toBe('/recipes/sopa');
	});

	it('is null for the manual group, an unknown label or a missing note', () => {
		const items = [item({ label: 'Arroz', path: 'Arroz.md' })];
		expect(groupHref('', items, slugs)).toBeNull();
		expect(groupHref('Sopa', items, slugs)).toBeNull();
		expect(groupHref('Arroz', items, slugs)).toBeNull();
	});
});
