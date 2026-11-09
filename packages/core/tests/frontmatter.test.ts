import { describe, expect, it } from 'vitest';
import { frontmatterTags, parseFrontmatter } from '../src/frontmatter.ts';
import { stripFrontmatter } from '../src/parser/recipe-frontmatter-strip.ts';
import { parseRecipeFile } from '../src/parser/recipe-ingredients.ts';
import { readRecipeMultiplier } from '../src/parser/recipe-multiplier.ts';
import { DEFAULT_SETTINGS } from '../src/settings/settings-defaults.ts';

// The corpus note shape (DESIGN.md §6).
const NOTE_LF = [
	'---',
	'tags:',
	'  - Food',
	'  - Meat',
	'source: https://example.com/receita',
	'servings: "4"',
	'created: 2026-08-09 23:30',
	'multiplier: 2',
	'---',
	'# Arroz de pato',
	'',
	'---',
	'',
	'- *200 g* arroz',
	'- Sal q.b.',
	'',
	'---',
	'',
	'1. Cozer.',
	''
].join('\n');
const NOTE_CRLF = NOTE_LF.replace(/\n/g, '\r\n');
const BOM = String.fromCharCode(0xfeff);
const WINDOWS_PATH = ['Receitas', 'Arroz de pato.md'].join(String.fromCharCode(92));

describe('parseFrontmatter', () => {
	it('parses the YAML block and returns the body', () => {
		const { data, body, error } = parseFrontmatter(NOTE_LF);
		expect(error).toBeNull();
		expect(data).toEqual({
			tags: ['Food', 'Meat'],
			source: 'https://example.com/receita',
			servings: '4',
			created: '2026-08-09 23:30',
			multiplier: 2
		});
		expect(body.startsWith('# Arroz de pato\n')).toBe(true);
	});

	it('parses a CRLF note to the same data, with no CR in any value', () => {
		const lf = parseFrontmatter(NOTE_LF);
		const crlf = parseFrontmatter(NOTE_CRLF);
		expect(crlf.error).toBeNull();
		expect(crlf.data).toEqual(lf.data);
		expect(JSON.stringify(crlf.data)).not.toContain('\\r');
		expect(crlf.body.startsWith('# Arroz de pato\r\n')).toBe(true);
	});

	it('uses the same boundary as stripFrontmatter, and keeps the block byte for byte', () => {
		for (const note of [NOTE_LF, NOTE_CRLF]) {
			const { frontmatter, body } = parseFrontmatter(note);
			expect(body).toBe(stripFrontmatter(note));
			expect(frontmatter + body).toBe(note);
		}
	});

	it('returns empty data when there is no block', () => {
		expect(parseFrontmatter('# Title\n\nText')).toEqual({
			data: {},
			frontmatter: '',
			body: '# Title\n\nText',
			error: null
		});
	});

	it('returns empty data for an empty block and for a block that is not a mapping', () => {
		expect(parseFrontmatter('---\n---\nBody').data).toEqual({});
		expect(parseFrontmatter('---\r\n- a\r\n- b\r\n---\r\nBody').data).toEqual({});
		expect(parseFrontmatter('---\njust a string\n---\nBody').data).toEqual({});
	});

	it('does not throw on invalid YAML', () => {
		const result = parseFrontmatter('---\ntags: [Food\n---\nBody');
		expect(result.data).toEqual({});
		expect(result.error).toEqual(expect.any(String));
		expect(result.body).toBe('Body');
	});

	it('drops a leading UTF-8 BOM, as the TextDecoder read in Obsidian did', () => {
		for (const note of [NOTE_LF, NOTE_CRLF]) {
			const withBom = parseFrontmatter(BOM + note);
			expect(withBom).toEqual(parseFrontmatter(note));
		}
	});

	it('handles a note whose frontmatter is the whole file', () => {
		expect(parseFrontmatter('---\r\nservings: "2"\r\n---').data).toEqual({ servings: '2' });
	});
});

describe('frontmatterTags', () => {
	it('reads a list of tags', () => {
		expect(frontmatterTags(parseFrontmatter(NOTE_CRLF).data)).toEqual(['Food', 'Meat']);
	});

	it('removes a leading # from a hash-prefixed tag (CLAUDE.md trap)', () => {
		const { data } = parseFrontmatter('---\ntags: ["#Food", "#Meat"]\n---\n');
		expect(frontmatterTags(data)).toEqual(['Food', 'Meat']);
	});

	it('splits the string form on commas and spaces', () => {
		expect(frontmatterTags({ tags: '#Food, Meat  #Fish' })).toEqual(['Food', 'Meat', 'Fish']);
	});

	it('also reads the older tag key, and drops duplicates and empty entries', () => {
		expect(frontmatterTags({ tags: ['Food', '#', ''], tag: '#Food Vegan' })).toEqual(['Food', 'Vegan']);
	});

	it('returns an empty list when there are no tags or the value is not usable', () => {
		expect(frontmatterTags({})).toEqual([]);
		expect(frontmatterTags({ tags: null })).toEqual([]);
		expect(frontmatterTags({ tags: { a: 1 } })).toEqual([]);
	});
});

describe('parseRecipeFile (plain path and text instead of App and TFile)', () => {
	const settings = { ...DEFAULT_SETTINGS, recipeLocale: 'pt-PT' };

	it('reads the multiplier from the note frontmatter', () => {
		expect(readRecipeMultiplier(parseFrontmatter(NOTE_CRLF).data)).toBe(2);
	});

	it('parses the ingredients of an LF and a CRLF note the same way', () => {
		const lf = parseRecipeFile('Receitas/Arroz de pato.md', NOTE_LF, settings);
		const crlf = parseRecipeFile('Receitas/Arroz de pato.md', NOTE_CRLF, settings);
		expect(lf).toMatchObject([
			{ quantity: 400, unit: 'g', name: 'arroz', sourcePath: 'Receitas/Arroz de pato.md', sourceLabel: 'Arroz de pato' },
			{ quantity: null, unit: '', name: 'sal', note: 'q.b.' }
		]);
		expect(crlf.map(({ raw: _raw, ...rest }) => rest)).toEqual(lf.map(({ raw: _raw, ...rest }) => rest));
	});

	it('reads the multiplier of a note that starts with a UTF-8 BOM', () => {
		const withBom = parseRecipeFile('Receitas/Arroz de pato.md', BOM + NOTE_CRLF, settings);
		expect(withBom.map(({ raw: _raw, ...rest }) => rest)).toEqual(
			parseRecipeFile('Receitas/Arroz de pato.md', NOTE_CRLF, settings).map(({ raw: _raw, ...rest }) => rest)
		);
		expect(withBom[0]).toMatchObject({ quantity: 400 });
	});

	it('takes the source label from a Windows path too', () => {
		const [first] = parseRecipeFile(WINDOWS_PATH, NOTE_LF, settings);
		expect(first).toMatchObject({ sourcePath: WINDOWS_PATH, sourceLabel: 'Arroz de pato' });
	});

	it('rejects an unknown or wrongly cased locale instead of parsing English', () => {
		for (const recipeLocale of ['pt-pt', '', 'kl-KL']) {
			expect(() => parseRecipeFile('R/x.md', NOTE_LF, { ...DEFAULT_SETTINGS, recipeLocale })).toThrow(/Unknown recipe locale/);
		}
	});
});
