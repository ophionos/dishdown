import { describe, expect, it } from 'vitest';
import { ImportError } from './import-read.ts';
import { READ_LIMITS, runImport, type ImportTask, type ReadLimits } from './import-runner.ts';

const page = (html: string, url = 'https://a.pt/r'): ImportTask => ({
	kind: 'page',
	page: { url, contentType: 'text/html; charset=utf-8', body: Buffer.from(html) },
	url,
	locale: 'pt-PT'
});
const RECIPE = '<script type="application/ld+json">{"@type":"Recipe","name":"Sopa","recipeIngredient":["1 kg de arroz"],"recipeInstructions":["Coza."]}</script>';
const DEEP = `<body>${'<div>'.repeat(200_000)}x`;

/** The code of the refusal, or "ok". */
async function outcome(task: ImportTask, limits: Partial<ReadLimits> = {}): Promise<string> {
	try {
		await runImport(task, { ...READ_LIMITS, ...limits });
		return 'ok';
	} catch (e) {
		if (e instanceof ImportError) return e.code;
		throw e;
	}
}

describe('runImport', () => {
	it('stops a page over the time limit, and the server answers meanwhile', async () => {
		let ticks = 0;
		const tick = setInterval(() => ticks++, 10);
		const code = await outcome(page(DEEP), { timeoutMs: 1000 });
		clearInterval(tick);
		expect(code).toBe('importTooComplex');
		expect(ticks).toBeGreaterThan(10);
	});

	it('reads the next page after one that was stopped', async () => {
		const [bad, good] = await Promise.all([outcome(page(DEEP), { timeoutMs: 1000 }), runImport(page(RECIPE))]);
		expect(bad).toBe('importTooComplex');
		expect(good.recipe.title).toBe('Sopa');
	});

	it('stops a page over the memory limit', async () => {
		// Far under the time limit, so the memory limit is what stops it.
		const wide = page(`<body>${'<p>a</p>'.repeat(300_000)}`);
		expect(await outcome(wide, { maxHeapMb: 40, timeoutMs: 60_000 })).toBe('importTooComplex');
	}, 15_000);

	it('refuses data nested deeper than the stack', async () => {
		const deep = `${'['.repeat(100_000)}"a"${']'.repeat(100_000)}`;
		const html = `<script type="application/ld+json">{"@type":"Recipe","name":"x","recipeInstructions":${deep}}</script>`;
		expect(await outcome(page(html))).toBe('importTooComplex');
	});

	it('keeps the code, the status and the text of a refusal', async () => {
		await expect(runImport({ kind: 'text', text: 'x'.repeat(100_001), title: '', locale: 'en' })).rejects.toMatchObject({
			code: 'importTextTooLong',
			status: 413,
			message: 'The text is too long.'
		});
	});

	// Dishdown's own patterns: each took from seconds to minutes at this size.
	it.each([
		['tags without an end in pasted text', { kind: 'text', text: '<'.repeat(100_000), title: '', locale: 'en' }],
		['tags without an end in the recipe data', page(RECIPE.replace('Sopa', `x${'<'.repeat(300_000)}`))],
		['a nutrition value of digits', page(RECIPE.replace('"name"', `"nutrition":{"calories":"${'1'.repeat(300_000)}"},"name"`))],
		['meta tags without an end', page('<meta property="og:description" content="'.repeat(10_000), 'https://www.youtube.com/watch?v=abcdefghijk')]
	] satisfies [string, ImportTask][])('reads %s in time', async (_name, task) => {
		expect(await outcome(task, { timeoutMs: 4000 })).not.toBe('importTooComplex');
	});
});
