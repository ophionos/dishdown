import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { messagesFor } from '#lib/i18n/index.ts';
import { createRequestFromForm, emptyNewRecipeForm } from './import-form.ts';
import { prepareImport, readPickedFiles, runImport, type ImportOptions, type PreparedRecipe } from './file-import.ts';

const SCHEMA = (name: string, extra: object = {}) => ({
	'@context': 'https://schema.org',
	'@type': 'Recipe',
	name,
	recipeIngredient: ['1 egg'],
	recipeInstructions: [{ '@type': 'HowToStep', text: 'Boil.' }],
	...extra
});
const MEALIE = { slug: 'a', name: 'Mealie cake', org_url: 'https://example.com/a', recipe_ingredient: [{ display: '2 eggs' }], recipe_instructions: [{ text: 'Bake.' }] };

const jsonFile = (name: string, data: unknown): File => new File([JSON.stringify(data)], name, { type: 'application/json' });
const zipFile = (name: string, entries: Record<string, Uint8Array>): File => new File([zipSync(entries)], name, { type: 'application/zip' });

describe('readPickedFiles', () => {
	it('reads .json files and expands .zip files under the zip name', async () => {
		const read = await readPickedFiles([
			jsonFile('a.json', SCHEMA('A')),
			zipFile('m.zip', { 'cake/cake.json': strToU8(JSON.stringify(MEALIE)), 'cake/image.jpg': new Uint8Array([1, 2]), '__MACOSX/x': strToU8('.') })
		]);
		expect(read.problems).toEqual([]);
		expect(read.entries.map((e) => [e.path, e.fromZip])).toEqual([
			['a.json', false],
			['m.zip/cake/cake.json', true],
			['m.zip/cake/image.jpg', true]
		]);
	});

	it('reports other file types, a corrupt zip and a Mealie full backup, and keeps the rest', async () => {
		const read = await readPickedFiles([
			new File(['x'], 'notes.txt'),
			new File([new Uint8Array([1, 2, 3])], 'bad.zip'),
			zipFile('backup.zip', { 'database.json': strToU8('{}') }),
			jsonFile('ok.json', SCHEMA('Ok'))
		]);
		expect(read.entries.map((e) => e.path)).toEqual(['ok.json']);
		expect(read.problems.map((p) => p.label)).toEqual(['notes.txt', 'bad.zip', 'backup.zip']);
		expect(read.problems[0]!.reason).toContain('.json and .zip');
		expect(read.problems[2]!.reason).toContain('full backup');
	});
});

describe('the reasons of core in the page language', () => {
	const pt = messagesFor('pt-PT').importer;

	it('shows a Mealie full backup in pt-PT, and keeps the code', async () => {
		const read = await readPickedFiles([zipFile('backup.zip', { 'database.json': strToU8('{}') })], pt);
		expect(read.problems).toEqual([{ label: 'backup.zip', reason: pt.fullBackup, code: 'fullBackup' }]);
		expect(pt.fullBackup).not.toContain('full backup');
	});

	it('shows invalid JSON in pt-PT, also in a CRLF file', async () => {
		const read = await readPickedFiles([new File(['{nope\r\n'], 'bad.json'), new File(['{\r\n nope\r\n}\r\n'], 'crlf.json')], pt);
		const prepared = prepareImport(read, pt);
		expect(prepared.problems.map((p) => [p.label, p.reason])).toEqual([
			['bad.json', pt.notJson],
			['crlf.json', pt.notJson]
		]);
		expect(pt.notJson).toBe('JSON inválido.');
	});

	it('shows English by default', async () => {
		const prepared = prepareImport(await readPickedFiles([new File(['{nope'], 'bad.json')]));
		expect(prepared.problems[0]!.reason).toBe('Not valid JSON.');
	});
});

describe('prepareImport', () => {
	it('lists the recipes found and the files that are not recipes', async () => {
		const read = await readPickedFiles([
			jsonFile('a.json', SCHEMA('A')),
			jsonFile('many.json', [SCHEMA('B'), { hello: 'world' }]),
			jsonFile('mealie.json', MEALIE),
			new File(['{nope'], 'bad.json'),
			new File(['x'], 'x.txt')
		]);
		const prepared = prepareImport(read);
		expect(prepared.recipes.map((r) => [r.label, r.title, r.hasImage])).toEqual([
			['a.json', 'A', false],
			['many.json#1', 'B', false],
			['mealie.json', 'Mealie cake', false]
		]);
		expect(prepared.problems.map((p) => p.label).sort()).toEqual(['bad.json', 'many.json#2', 'x.txt']);
		expect(prepared.problems.find((p) => p.label === 'many.json#2')!.reason).toContain('recipe');
	});

	it('pairs a zip image with its recipe', async () => {
		const read = await readPickedFiles([zipFile('m.zip', { 'cake/cake.json': strToU8(JSON.stringify(MEALIE)), 'cake/original.webp': new Uint8Array([1]) })]);
		const prepared = prepareImport(read);
		expect(prepared.recipes[0]!.hasImage).toBe(true);
	});

	it('keeps a CRLF JSON file and a title that has line breaks on one line', async () => {
		const read = await readPickedFiles([new File([`{\r\n"@type": "Recipe",\r\n"name": "Two\\nlines"\r\n}\r\n`], 'c.json')]);
		expect(prepareImport(read).recipes[0]!.title).toBe('Two lines');
	});
});

interface Call {
	url: string;
	method: string;
	headers: Record<string, string>;
	body: unknown;
}

/** A fetch that records its calls and answers from `answer`. */
function fakeFetch(answer: (call: Call) => { status: number; body: unknown }): { fetcher: typeof fetch; calls: Call[] } {
	const calls: Call[] = [];
	const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const headers: Record<string, string> = {};
		new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
		const isJson = headers['content-type'] === 'application/json';
		const call: Call = { url: String(input), method: init?.method ?? 'GET', headers, body: isJson ? JSON.parse(String(init?.body)) : init?.body };
		calls.push(call);
		const { status, body } = answer(call);
		return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
	}) as typeof fetch;
	return { fetcher, calls };
}

const recipe = (title: string, hasImage = false): PreparedRecipe => ({
	label: `${title}.json`,
	title,
	hasImage,
	recipe: {
		title,
		description: '',
		heroImage: null,
		servings: '4',
		prepTime: 10,
		cookTime: null,
		totalTime: null,
		ingredientGroups: [{ name: null, items: ['1 egg'] }],
		instructionGroups: [{ name: null, items: ['Boil.'] }],
		notesGroups: [],
		sourceUrl: '',
		calories: null,
		protein: null,
		fat: null,
		carbs: null
	},
	image: hasImage ? { path: 'z/full.jpg', bytes: new Uint8Array([9, 9]) } : null
});

const options = (over: Partial<ImportOptions> = {}): ImportOptions => ({ folder: '', policy: 'skip', isCancelled: () => false, onProgress: () => {}, ...over });
const resize = async (): Promise<Blob> => new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' });

const created = (title: string) => ({ slug: title.toLowerCase().replace(/ /g, '-'), title });

describe('runImport', () => {
	it('creates each recipe in order with the folder and the policy', async () => {
		const { fetcher, calls } = fakeFetch((c) => ({ status: 201, body: created((c.body as { title: string }).title) }));
		const out = await runImport([recipe('A'), recipe('B')], options({ folder: ' Sopas/ ', policy: 'keep-both' }), { fetch: fetcher, resize });
		expect(out.cancelled).toBe(false);
		expect(calls.map((c) => c.url)).toEqual(['/api/recipes', '/api/recipes']);
		expect(calls[0]!.body).toMatchObject({ title: 'A', folder: 'Sopas', ifTaken: 'number', servings: '4', prepTime: '10', image: '' });
		expect(out.results).toEqual([
			{ label: 'A.json', status: 'imported', title: 'A', slug: 'a', warnings: [] },
			{ label: 'B.json', status: 'imported', title: 'B', slug: 'b', warnings: [] }
		]);
	});

	it('shows the final title that the server chose', async () => {
		const { fetcher } = fakeFetch(() => ({ status: 201, body: { slug: 'a-2', title: 'A (2)' } }));
		const out = await runImport([recipe('A')], options({ policy: 'keep-both' }), { fetch: fetcher, resize });
		expect(out.results[0]).toMatchObject({ status: 'imported', title: 'A (2)', slug: 'a-2' });
	});

	it('uploads a bundled image first, resized, and puts its path in the create', async () => {
		let resized = 0;
		const { fetcher, calls } = fakeFetch((c) =>
			c.url.startsWith('/api/images') ? { status: 201, body: { path: 'images/imported/a-1234abcd.jpg' } } : { status: 201, body: created('A') }
		);
		const out = await runImport(
			[recipe('Bolo & Café', true)],
			options(),
			{
				fetch: fetcher,
				resize: async (blob) => {
					resized++;
					expect(blob.size).toBe(2);
					return resize();
				}
			}
		);
		expect(resized).toBe(1);
		expect(calls.map((c) => c.url)).toEqual([`/api/images?title=${encodeURIComponent('Bolo & Café')}`, '/api/recipes']);
		expect(calls[0]!.headers['content-type']).toBe('image/jpeg');
		expect(calls[1]!.body).toMatchObject({ image: 'images/imported/a-1234abcd.jpg' });
		expect(out.results[0]!.status).toBe('imported');
	});

	it('imports without the image, with a warning, when the image cannot be saved', async () => {
		const { fetcher, calls } = fakeFetch((c) => (c.url.startsWith('/api/images') ? { status: 415, body: { message: 'The image must be a JPEG, WebP or PNG image.' } } : { status: 201, body: created('A') }));
		const out = await runImport([recipe('A', true)], options(), { fetch: fetcher, resize });
		expect(out.results[0]!.status).toBe('imported');
		expect(out.results[0]!.warnings[0]).toContain('image');
		expect((calls[1]!.body as { image: string }).image).toBe('');

		const failing = fakeFetch(() => ({ status: 201, body: created('A') }));
		const out2 = await runImport([recipe('A', true)], options(), {
			fetch: failing.fetcher,
			resize: async () => {
				throw new Error('The browser cannot read this image.');
			}
		});
		expect(out2.results[0]!.warnings[0]).toContain('browser cannot read');
		expect(failing.calls.map((c) => c.url)).toEqual(['/api/recipes']);
	});

	it('marks a taken name as skipped under "skip", and as failed under "keep-both" (409 after 99 tries)', async () => {
		const { fetcher } = fakeFetch(() => ({ status: 409, body: { message: 'A recipe with this name already exists in that folder.' } }));
		const skipped = await runImport([recipe('A')], options({ policy: 'skip' }), { fetch: fetcher, resize });
		expect(skipped.results[0]).toMatchObject({ status: 'skipped', title: 'A' });
		expect(skipped.results[0]!.reason).toContain('already exists');
		const failed = await runImport([recipe('A')], options({ policy: 'keep-both' }), { fetch: fetcher, resize });
		expect(failed.results[0]!.status).toBe('failed');
	});

	it('does not stop the batch when one recipe fails, and says why', async () => {
		let n = 0;
		const { fetcher } = fakeFetch((c) => {
			n++;
			if (n === 2) return { status: 400, body: { message: 'The recipe needs a title.' } };
			return { status: 201, body: created((c.body as { title: string }).title) };
		});
		const out = await runImport([recipe('A'), recipe('B'), recipe('C')], options(), { fetch: fetcher, resize });
		expect(out.results.map((r) => r.status)).toEqual(['imported', 'failed', 'imported']);
		expect(out.results[1]!.reason).toBe('The recipe needs a title.');
	});

	it('survives a network error', async () => {
		const fetcher = (async () => {
			throw new TypeError('network');
		}) as typeof fetch;
		const out = await runImport([recipe('A'), recipe('B')], options(), { fetch: fetcher, resize });
		expect(out.results.map((r) => r.status)).toEqual(['failed', 'failed']);
	});

	it('checks for Stop between recipes and reports progress', async () => {
		let stop = false;
		const { fetcher, calls } = fakeFetch((c) => {
			stop = true; // the user presses Stop while the first recipe is being created
			return { status: 201, body: created((c.body as { title: string }).title) };
		});
		const progress: [number, number][] = [];
		const out = await runImport(
			[recipe('A'), recipe('B'), recipe('C')],
			options({ isCancelled: () => stop, onProgress: (done, total) => progress.push([done, total]) }),
			{ fetch: fetcher, resize }
		);
		expect(out.cancelled).toBe(true);
		expect(out.results).toHaveLength(1);
		expect(calls).toHaveLength(1);
		expect(progress).toEqual([[0, 3], [1, 3]]);
	});
});

describe('createRequestFromForm with an uploaded image', () => {
	it('passes an upload path and a URL through', () => {
		for (const image of ['images/imported/a-1234abcd.jpg', 'https://example.com/a.jpg']) {
			const req = createRequestFromForm({ ...emptyNewRecipeForm(), title: 'A', image });
			expect(req).toMatchObject({ image });
		}
	});
});
