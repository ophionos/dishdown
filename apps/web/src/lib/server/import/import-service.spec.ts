import { readFileSync } from 'node:fs';
import { cp, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MAX_AI_IMAGE_BYTES, parseImportRequest } from '#lib/import-types.ts';
import { parseCreateRequest, type CreateRequest } from '#lib/recipe-edit-types.ts';
import { startApp, type AppState } from '../app-state.ts';
import { recipePageView } from '../recipe-view.ts';
import { capturingLogger, EXAMPLES_DATA_DIR } from '../test-helpers.ts';
import { ImportError } from './import-read.ts';
import { importFromText, importFromUrl, saveImportedImage, type Fetcher } from './import-service.ts';
import { FetchError, type FetchResult } from './safe-fetch.ts';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

/** Answers from a table; a missing URL is a FetchError, as from a refused host. Records the URLs asked for. */
function fakeFetcher(pages: Record<string, Partial<Omit<FetchResult, 'body'>> & { body: string | Buffer }>): Fetcher & { asked: string[] } {
	const asked: string[] = [];
	const fn = async (url: string): Promise<FetchResult> => {
		asked.push(url);
		const p = pages[url];
		if (!p) throw new FetchError('fetchNotPublic', 'Import only reads public web addresses.');
		return { url: p.url ?? url, contentType: p.contentType ?? 'text/html; charset=utf-8', body: Buffer.isBuffer(p.body) ? p.body : Buffer.from(p.body) };
	};
	return Object.assign(fn, { asked });
}

const RECIPE_PAGE = `<html><head><script type="application/ld+json">
{"@type":"Recipe","name":"Arroz de pato","image":"/img/pato.jpg","recipeYield":"Serves: 4 #pato",
 "recipeIngredient":["1 pato","400 g de arroz"],"recipeInstructions":[{"@type":"HowToStep","text":"Coza o pato."}],
 "nutrition":{"calories":"610 kcal"}}
</script></head><body></body></html>`;

async function importError(p: Promise<unknown>): Promise<ImportError> {
	try {
		await p;
	} catch (e) {
		if (e instanceof ImportError) return e;
		throw e;
	}
	throw new Error('expected an ImportError');
}

describe('importFromUrl', () => {
	it('reads a recipe page and resolves the image against the final address', async () => {
		const fetcher = fakeFetcher({ 'https://a.pt/r': { url: 'https://www.a.pt/receitas/r', body: RECIPE_PAGE } });
		const { recipe, warning } = await importFromUrl(' https://a.pt/r ', 'pt-PT', fetcher);
		expect(recipe.title).toBe('Arroz de pato');
		expect(recipe.heroImage).toBe('https://www.a.pt/img/pato.jpg');
		expect(recipe.sourceUrl).toBe('https://a.pt/r');
		// A plain frontmatter value: no "key: " and no "#".
		expect(recipe.servings).toBe('Serves 4 pato');
		expect(recipe.calories).toBe(610);
		expect(warning).toBeNull();
	});

	it('warns when the recipe data has no steps', async () => {
		const html = '<script type="application/ld+json">{"@type":"Recipe","name":"X","recipeIngredient":["sal"]}</script>';
		const { warning } = await importFromUrl('https://a.pt/x', 'pt-PT', fakeFetcher({ 'https://a.pt/x': { body: html } }));
		expect(warning).toEqual({ message: 'No steps were found. Add them before you save.', code: 'importEmpty', params: { missing: 'steps' } });
	});

	it('refuses Instagram without a request, and explains a page without recipe data', async () => {
		const fetcher = fakeFetcher({ 'https://blog.pt/': { body: '<p>Olá</p>' }, 'https://a.pt/foto.jpg': { body: PNG, contentType: 'image/png' } });
		expect((await importError(importFromUrl('https://www.instagram.com/p/abc/', 'pt-PT', fetcher))).message).toMatch(/^Instagram/);
		expect(fetcher.asked).toEqual([]);
		expect((await importError(importFromUrl('https://blog.pt/', 'pt-PT', fetcher))).message).toMatch(/could not find a recipe/);
		expect((await importError(importFromUrl('https://a.pt/foto.jpg', 'pt-PT', fetcher))).message).toBe('That address is not a web page.');
		const refused = await importError(importFromUrl('http://10.0.0.1/', 'pt-PT', fetcher));
		expect([refused.status, refused.message]).toEqual([422, 'Import only reads public web addresses.']);
		expect(refused.code).toBe('fetchNotPublic');
	});

	it('gives every refusal a code for the page text', async () => {
		const fetcher = fakeFetcher({ 'https://blog.pt/': { body: '<p>Olá</p>' }, 'https://a.pt/foto.jpg': { body: PNG, contentType: 'image/png' } });
		expect((await importError(importFromUrl('https://www.instagram.com/p/abc/', 'pt-PT', fetcher))).code).toBe('importInstagram');
		expect((await importError(importFromUrl('https://blog.pt/', 'pt-PT', fetcher))).code).toBe('importNoRecipe');
		expect((await importError(importFromUrl('https://a.pt/foto.jpg', 'pt-PT', fetcher))).code).toBe('importNotWebPage');
		expect((await importError(importFromUrl('  ', 'pt-PT', fetcher))).code).toBe('importUrlMissing');
		const fetchFailed = async (): Promise<never> => {
			throw new FetchError('fetchStatus', 'The site answered 404.', { status: 404 });
		};
		const status = await importError(importFromUrl('https://a.pt/x', 'pt-PT', fetchFailed));
		expect([status.status, status.code, status.params]).toEqual([422, 'fetchStatus', { status: 404 }]);
		expect((await importError(importFromText('  ', '', 'pt-PT'))).code).toBe('importTextMissing');
	});

	it('reads a page without recipe data as text, with a warning and the share image', async () => {
		const html = `<html><head><meta property="og:image" content="/bolo.jpg"></head><body><nav>Início</nav><article>
			<h1>Bolo de laranja</h1><h2>Ingredientes</h2><ul><li>3 ovos</li><li>200 g de açúcar</li></ul>
			<h2>Preparação</h2><ol><li>Bata os ovos com o açúcar.</li><li>Leve ao forno.</li></ol></article></body></html>`;
		const { recipe, warning } = await importFromUrl('https://blog.pt/bolo', 'pt-PT', fakeFetcher({ 'https://blog.pt/bolo': { body: html } }));
		expect(recipe.title).toBe('Bolo de laranja');
		expect(recipe.ingredientGroups.flatMap((g) => g.items)).toEqual(['3 ovos', '200 g de açúcar']);
		expect(recipe.instructionGroups.flatMap((g) => g.items)).toEqual(['Bata os ovos com o açúcar.', 'Leve ao forno.']);
		expect(recipe.sourceUrl).toBe('https://blog.pt/bolo');
		expect(recipe.heroImage).toBe('https://blog.pt/bolo.jpg');
		expect(warning?.message).toMatch(/no recipe data, so Dishdown read its text/);
		expect(warning?.code).toBe('importTextFallback');
	});

	it('uses the site rule for its host without the text warning, and not for another host', async () => {
		const html = readFileSync(new URL('./fixtures/milaneza.html', import.meta.url), 'utf8');
		const fetcher = fakeFetcher({
			'https://milaneza.pt/receitas/massa': { body: html },
			'https://blog.pt/massa': { body: html },
			'https://short.link/m': { url: 'https://www.milaneza.pt/receitas/massa', body: html }
		});
		const site = await importFromUrl('https://milaneza.pt/receitas/massa', 'pt-PT', fetcher);
		expect(site.warning).toBeNull();
		expect(site.recipe.title).toBe('Massa de teste com atum');
		expect(site.recipe.servings).toBe('2 pessoas');
		expect(site.recipe.heroImage).toBe('https://milaneza.pt/recipe_images/massa-de-teste_large.jpg');
		expect(site.recipe.ingredientGroups.flatMap((g) => g.items)).toEqual(['250 g de massa de teste', '1 lata de atum', 'Sal q.b.']);
		expect(site.recipe.sourceUrl).toBe('https://milaneza.pt/receitas/massa');

		const other = await importFromUrl('https://blog.pt/massa', 'pt-PT', fetcher);
		expect(other.warning?.message).toMatch(/no recipe data, so Dishdown read its text/);
		expect(other.warning?.code).toBe('importTextFallback');
		expect(other.recipe.heroImage).toBeNull();

		// A redirect to the site: the final address picks the rule; the source stays as given.
		const redirected = await importFromUrl('https://short.link/m', 'pt-PT', fetcher);
		expect([redirected.warning, redirected.recipe.title, redirected.recipe.sourceUrl]).toEqual([null, 'Massa de teste com atum', 'https://short.link/m']);
	});

	it('runs the pescanova rule before the page microdata', async () => {
		const html = readFileSync(new URL('./fixtures/pescanova.html', import.meta.url), 'utf8');
		const fetcher = fakeFetcher({ 'https://www.pescanova.pt/receitas/peixe': { body: html }, 'https://blog.pt/peixe': { body: html } });
		const site = await importFromUrl('https://www.pescanova.pt/receitas/peixe', 'pt-PT', fetcher);
		expect(site.recipe.ingredientGroups[0]!.items[0]).toBe('2 postas de peixe de teste');
		// The generic microdata reader keeps the bullet.
		const generic = await importFromUrl('https://blog.pt/peixe', 'pt-PT', fetcher);
		expect(generic.recipe.ingredientGroups[0]!.items[0]).toBe('•2 postas de peixe de teste');
	});

	it('reads a YouTube description with the locale section words', async () => {
		const description = 'Ingredientes:\n- 2 ovos\n- sal\nPreparação:\n1. Bata os ovos.';
		const html = `<meta property="og:title" content="Omelete - YouTube"><meta property="og:description" content="${description}">`;
		const url = 'https://www.youtube.com/watch?v=x';
		const { recipe } = await importFromUrl(url, 'pt-PT', fakeFetcher({ [url]: { body: html } }));
		expect(recipe.title).toBe('Omelete');
		expect(recipe.ingredientGroups[0]!.items).toEqual(['- 2 ovos', '- sal']);
		expect(recipe.instructionGroups[0]!.items).toEqual(['Bata os ovos.']);
		expect(recipe.sourceUrl).toBe(url);
	});
});

describe('importFromText', () => {
	it('reads Portuguese section headings and the given title', async () => {
		const { recipe, warning } = await importFromText('Ingredientes\n200 g de farinha\nPreparação\nMisture tudo.', 'Bolo', 'pt-PT');
		expect(recipe.title).toBe('Bolo');
		expect(recipe.ingredientGroups[0]!.items).toEqual(['200 g de farinha']);
		expect(recipe.instructionGroups[0]!.items).toEqual(['Misture tudo.']);
		expect(warning).toBeNull();
	});

	it('refuses empty text', async () => {
		await expect(importFromText('  ', '', 'pt-PT')).rejects.toThrow('Paste the recipe text first.');
	});
});

describe('parseImportRequest', () => {
	it('checks the kind and the fields', () => {
		expect(parseImportRequest({ kind: 'url', url: 'https://a.pt' })).toEqual({ kind: 'url', url: 'https://a.pt' });
		expect(parseImportRequest({ kind: 'text', text: 'x' })).toEqual({ kind: 'text', text: 'x', title: '' });
		expect(parseImportRequest({ kind: 'text', text: 'x', title: 'a\nb' })).toBe('The title is not valid.');
		expect(parseImportRequest({ kind: 'file' })).toBe('Unknown import kind.');
		expect(parseImportRequest(null)).toBe('The body must be an object.');
	});

	it('takes the "Read with AI" choice on a text import (#43)', () => {
		expect(parseImportRequest({ kind: 'text', text: 'x', title: 'T', ai: true })).toEqual({ kind: 'text', text: 'x', title: 'T', ai: true });
		expect(parseImportRequest({ kind: 'text', text: 'x', ai: false })).toEqual({ kind: 'text', text: 'x', title: '' });
		expect(parseImportRequest({ kind: 'text', text: 'x', ai: 'yes' })).toBe('The AI choice is not valid.');
	});

	it('checks the data URI of a photo (#43)', async () => {
		const png = `data:image/png;base64,${Buffer.from('a photo').toString('base64')}`;
		expect(parseImportRequest({ kind: 'photo', image: png })).toEqual({ kind: 'photo', image: png });
		const jpeg = `data:image/jpeg;base64,${Buffer.alloc(MAX_AI_IMAGE_BYTES, 1).toString('base64')}`;
		expect(parseImportRequest({ kind: 'photo', image: jpeg })).toEqual({ kind: 'photo', image: jpeg });
		expect(parseImportRequest({ kind: 'photo', image: 'data:image/webp;base64,AAAA' })).toEqual({ kind: 'photo', image: 'data:image/webp;base64,AAAA' });

		const bad = 'The photo is not valid.';
		expect(parseImportRequest({ kind: 'photo' })).toBe(bad);
		expect(parseImportRequest({ kind: 'photo', image: 42 })).toBe(bad);
		// The type prefix: only JPEG, PNG and WebP, only base64.
		expect(parseImportRequest({ kind: 'photo', image: 'data:image/gif;base64,AAAA' })).toBe(bad);
		expect(parseImportRequest({ kind: 'photo', image: 'data:image/svg+xml;base64,AAAA' })).toBe(bad);
		expect(parseImportRequest({ kind: 'photo', image: 'data:image/png,AAAA' })).toBe(bad);
		expect(parseImportRequest({ kind: 'photo', image: 'https://a.pt/x.png' })).toBe(bad);
		// Base64: the alphabet, the padding, the length.
		expect(parseImportRequest({ kind: 'photo', image: 'data:image/png;base64,' })).toBe(bad);
		expect(parseImportRequest({ kind: 'photo', image: 'data:image/png;base64,AA A' })).toBe(bad);
		expect(parseImportRequest({ kind: 'photo', image: 'data:image/png;base64,AAA' })).toBe(bad);
		expect(parseImportRequest({ kind: 'photo', image: 'data:image/png;base64,A===' })).toBe(bad);
		expect(parseImportRequest({ kind: 'photo', image: 'data:image/png;base64,AA=A' })).toBe(bad);
		// The decoded size.
		const large = `data:image/jpeg;base64,${Buffer.alloc(MAX_AI_IMAGE_BYTES + 1, 1).toString('base64')}`;
		expect(parseImportRequest({ kind: 'photo', image: large })).toBe('The photo is too large.');
	});
});

describe('saving the image', () => {
	let dir: string;
	let app: AppState;
	let fetcher: ReturnType<typeof fakeFetcher>;

	beforeEach(async () => {
		dir = await mkdtemp(join(tmpdir(), 'dd-import-'));
		await cp(EXAMPLES_DATA_DIR, dir, { recursive: true, filter: (src) => !src.endsWith('.db') });
		fetcher = fakeFetcher({
			'https://a.pt/pato.png': { body: PNG, contentType: 'image/png' },
			'https://a.pt/page.html': { body: '<html></html>' }
		});
		app = await startApp({ env: { DISHDOWN_DATA_DIR: dir, DISHDOWN_LOCALE: 'pt-PT' }, watch: false, log: capturingLogger(), database: ':memory:', fetcher });
	});

	afterEach(async () => {
		app.close();
		await rm(dir, { recursive: true, force: true });
	});

	const req = (over: Partial<CreateRequest>): CreateRequest => {
		const r = parseCreateRequest({ title: 'Arroz de pato', folder: '', recipeMd: true, ingredients: [{ name: null, items: ['1 pato'] }], steps: [], ...over });
		if (typeof r === 'string') throw new Error(r);
		return r;
	};

	it('never overwrites a file, and refuses what is not an image', async () => {
		expect(await saveImportedImage('https://a.pt/pato.png', 'Arroz: de pato', dir, fetcher)).toBe('images/Arroz de pato.png');
		expect(await saveImportedImage('https://a.pt/pato.png', 'Arroz de pato', dir, fetcher)).toBe('images/Arroz de pato 2.png');
		expect(await saveImportedImage('https://a.pt/page.html', 'X', dir, fetcher)).toBeNull();
		expect(await saveImportedImage('https://gone.pt/x.png', 'X', dir, fetcher)).toBeNull();
		expect(await readFile(join(dir, 'images', 'Arroz de pato 2.png'))).toEqual(PNG);
	});

	it('downloads the image at create and the recipe page shows it', async () => {
		const { slug } = await app.editor.create(
			req({ image: 'https://a.pt/pato.png', sourceUrl: 'https://a.pt/r', calories: 610, protein: 40.5, fat: null, carbs: null })
		);
		const text = await readFile(join(dir, 'recipes', 'Arroz de pato.md'), 'utf8');
		expect(text).toContain('image: images/Arroz de pato.png\n');
		expect(text).toContain('source: https://a.pt/r\n');
		expect(text).toMatch(/\ncalories: 610\n/);
		expect(text).toMatch(/\nprotein: 40\.5\n/);
		expect(recipePageView(app.index, slug, 'pt-PT')!.image).toMatch(/^\/images\/.*\.png$/);
	});

	it('keeps the URL when the download fails, and leaves no file for a name that is taken', async () => {
		await app.editor.create(req({ image: 'https://gone.pt/x.png' }));
		expect(await readFile(join(dir, 'recipes', 'Arroz de pato.md'), 'utf8')).toContain('image: https://gone.pt/x.png\n');
		const before = await readdir(join(dir, 'images'));
		await expect(app.editor.create(req({ image: 'https://a.pt/pato.png' }))).rejects.toThrow('already exists');
		expect(await readdir(join(dir, 'images'))).toEqual(before);
	});

	it('validates the new fields', () => {
		const base = { title: 'X', folder: '', recipeMd: true };
		expect(parseCreateRequest({ ...base, image: 'javascript:alert(1)' })).toBe('The image must be an http or https address.');
		expect(parseCreateRequest({ ...base, sourceUrl: 'https://a.pt/a b' })).toBe('The source must be an http or https address.');
		expect(parseCreateRequest({ ...base, fat: -1 })).toBe('A nutrition value is not valid.');
		expect(parseCreateRequest({ ...base, carbs: '12' })).toBe('A nutrition value is not valid.');
	});

	it('imports through the app with the configured locale', async () => {
		const result = await app.importer.fromText('Ingredientes\nsal\nPreparação\nMexa.', '');
		expect(result.recipe.instructionGroups[0]!.items).toEqual(['Mexa.']);
	});
});
