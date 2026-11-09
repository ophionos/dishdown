import { describe, expect, it } from 'vitest';
import { assignSlugs, baseSlug, pathHash } from './slug.ts';

describe('baseSlug', () => {
	it('folds accents, lower-cases and joins folders with "-"', () => {
		expect(baseSlug('Bacalhau à Brás.md')).toBe('bacalhau-a-bras');
		expect(baseSlug('Sobremesas/Arroz doce rápido.md')).toBe('sobremesas-arroz-doce-rapido');
		expect(baseSlug('Misto de frango, massa fusilli, brócolos.md')).toBe('misto-de-frango-massa-fusilli-brocolos');
	});

	it('gives the same slug for NFC and NFD spellings of a name', () => {
		const nfc = 'Almôndegas.md'.normalize('NFC');
		const nfd = 'Almôndegas.md'.normalize('NFD');
		expect(nfc).not.toBe(nfd);
		expect(baseSlug(nfd)).toBe(baseSlug(nfc));
		expect(pathHash(nfd)).toBe(pathHash(nfc));
	});

	it('is URL-safe and never empty', () => {
		expect(baseSlug('日本料理.md')).toMatch(/^recipe-[0-9a-f]{6}$/);
		expect(baseSlug('!!!.md')).toMatch(/^recipe-[0-9a-f]{6}$/);
		for (const p of ['a b/c?d#e.md', 'x%2e%2e/../y.md', 'Ça & ça.md']) {
			expect(baseSlug(p)).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
		}
	});
});

describe('assignSlugs', () => {
	it('keeps the plain slug for the path that sorts first and hashes the others', () => {
		const slugs = assignSlugs(['arroz-doce.md', 'Arroz doce.md', 'Sopa.md']);
		expect(slugs.get('Sopa.md')).toBe('sopa');
		expect(slugs.get('arroz-doce.md')).toBe(`arroz-doce-${pathHash('arroz-doce.md')}`);
		expect(slugs.get('Arroz doce.md')).toBe('arroz-doce');
	});

	it('does not depend on the input order', () => {
		const paths = ['Bolo.md', 'bolo.md', 'BOLO.md', 'Doces/Bolo.md', 'doces-bolo.md'];
		const a = assignSlugs(paths);
		const b = assignSlugs([...paths].reverse());
		expect([...a.entries()].sort()).toEqual([...b.entries()].sort());
		expect(new Set(a.values()).size).toBe(paths.length);
	});

	it('keeps a suffixed slug when other colliding files come and go', () => {
		const before = assignSlugs(['Bolo.md', 'bolo.md']).get('bolo.md');
		const after = assignSlugs(['Bolo.md', 'bolo.md', 'BOLO.md']).get('bolo.md');
		expect(after).toBe(before);
	});

	it('never gives two paths the same slug, even when a hash suffix meets a plain slug', () => {
		const victim = `bolo-${pathHash('bolo.md')}.md`;
		const slugs = assignSlugs(['Bolo.md', 'bolo.md', victim]);
		expect(new Set(slugs.values()).size).toBe(3);
	});
});
