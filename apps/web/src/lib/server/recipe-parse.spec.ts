import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '@dishdown/core';
import { errorText } from '#lib/client/error-text.ts';
import { parseRecipeText } from './recipe-parse.ts';

const settings = { ...DEFAULT_SETTINGS, recipeLocale: 'pt-PT' };
const BROKEN = '---\ntags: [Food\n---\n# Y\n\n---\n\n- *2* ovos\n\n---\n\n1. Coza.\n';

describe('the warnings of parseRecipeText', () => {
	it('is empty for valid frontmatter', () => {
		const ok = parseRecipeText('Y.md', '---\ntags: [Food]\n---\n# Y\n', settings, 1);
		expect(ok.warnings).toEqual([]);
	});

	for (const [name, text] of [
		['LF', BROKEN],
		['CRLF', BROKEN.replace(/\n/g, '\r\n')]
	] as const) {
		it(`gives broken YAML a coded warning (${name})`, () => {
			const parsed = parseRecipeText('Y.md', text, settings, 1);
			expect(parsed.warnings).toHaveLength(1);
			const w = parsed.warnings[0]!;
			expect(w.code).toBe('frontmatterUnreadable');
			expect(typeof w.params?.['detail']).toBe('string');
			expect(String(w.params?.['detail'])).not.toBe('');
			expect(w.message).toContain('not valid YAML');
			expect(w.message).toContain(String(w.params?.['detail']));
		});
	}

	it('shows the text of the page language, with the detail as it is', () => {
		const w = parseRecipeText('Y.md', BROKEN, settings, 1).warnings[0]!;
		const detail = String(w.params?.['detail']);
		expect(errorText('pt-PT', w)).toMatch(/^O frontmatter não é YAML válido/);
		expect(errorText('pt-PT', w).endsWith(detail)).toBe(true);
		expect(errorText('en', w)).toBe(w.message);
	});
});

describe('the ingredient names of the gallery item', () => {
	const TEXT = '# Y\n\n---\n\n- *2* ovos\n- *200 g* grão-de-bico\n- sal a gosto\n\n---\n\n1. Coza.\n';
	for (const [name, text] of [
		['LF', TEXT],
		['CRLF', TEXT.replace(/\n/g, '\r\n')]
	] as const) {
		it(`carries the name of every ingredient line (${name})`, () => {
			const parsed = parseRecipeText('Y.md', text, settings, 1);
			const names = parsed.gallery.ingredients;
			expect(names).toHaveLength(3);
			expect(names[0]).toBe('ovos');
			expect(names[1]).toBe('grão-de-bico');
			expect(names.every((n) => n === n.trim() && !n.includes('\r'))).toBe(true);
		});
	}

	it('is empty for a note without ingredients', () => {
		expect(parseRecipeText('Y.md', '# Y\n', settings, 1).gallery.ingredients).toEqual([]);
	});
});
