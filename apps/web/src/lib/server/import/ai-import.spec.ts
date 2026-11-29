import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { emptyNewRecipeForm, formFromImport } from '#lib/client/import-form.ts';
import type { AiConfig } from '../config.ts';
import { startApp } from '../app-state.ts';
import { capturingLogger } from '../test-helpers.ts';
import { AI_MAX_TOKENS, importWithAi, type AiFetch } from './ai-import.ts';
import { ImportError } from './import-service.ts';

const KEY = 'sk-test-0123456789';
const AI: AiConfig = { url: 'http://192.168.1.20:1234/v1', model: 'google/gemma-4-12b-qat', key: null };
const AI_WITH_KEY: AiConfig = { ...AI, key: KEY };
const PHOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

/** A valid answer of the model, as the schema asks for it. */
const ANSWER = {
	title: 'Bolo de laranja',
	description: 'Um bolo simples.',
	servings: '8 fatias',
	prepTime: 15,
	cookTime: 40,
	totalTime: null,
	ingredientGroups: [
		{ heading: null, lines: ['3 ovos', '200 g de açúcar', 'Sal q.b.'] },
		{ heading: 'Calda', lines: ['1 laranja'] }
	],
	instructionGroups: [{ heading: null, lines: ['Bata os ovos.', 'Leve ao forno.'] }],
	notes: ['Fica melhor no dia seguinte.'],
	calories: 320,
	protein: null,
	fat: 12.5,
	carbs: null
};

interface Call {
	url: string;
	init: RequestInit;
	body: Record<string, unknown>;
}

/** A fake fetch that answers `answer` (a chat completion with this content) and records each call. */
function fakeFetch(answer: (call: Call) => Response | Promise<Response>): AiFetch & { calls: Call[] } {
	const calls: Call[] = [];
	const fn: AiFetch = async (url, init) => {
		const call = { url: String(url), init, body: JSON.parse(String(init.body)) as Record<string, unknown> };
		calls.push(call);
		return answer(call);
	};
	return Object.assign(fn, { calls });
}

function completion(content: unknown): Response {
	return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }] }), {
		headers: { 'content-type': 'application/json' }
	});
}

const answering = (value: unknown): ReturnType<typeof fakeFetch> =>
	fakeFetch(() => completion(typeof value === 'string' ? value : JSON.stringify(value)));

async function importError(p: Promise<unknown>): Promise<ImportError> {
	try {
		await p;
	} catch (e) {
		if (e instanceof ImportError) return e;
		throw e;
	}
	throw new Error('Expected an ImportError.');
}

describe('importWithAi: the request', () => {
	it('posts a photo as an image_url part with the data URI, with a strict json_schema', async () => {
		const f = answering(ANSWER);
		await importWithAi({ kind: 'photo', image: PHOTO }, AI, f);
		expect(f.calls).toHaveLength(1);
		const { url, init, body } = f.calls[0]!;
		expect(url).toBe('http://192.168.1.20:1234/v1/chat/completions');
		expect(init.method).toBe('POST');
		expect(new Headers(init.headers).get('content-type')).toBe('application/json');
		expect(init.signal).toBeInstanceOf(AbortSignal);
		expect(body['model']).toBe('google/gemma-4-12b-qat');
		expect(body['temperature']).toBe(0);
		expect(body['max_tokens']).toBe(AI_MAX_TOKENS);
		const format = body['response_format'] as { type: string; json_schema: { name: string; strict: boolean; schema: Record<string, unknown> } };
		expect(format.type).toBe('json_schema');
		expect(format.json_schema.name).toBe('recipe');
		expect(format.json_schema.strict).toBe(true);
		expect(format.json_schema.schema['additionalProperties']).toBe(false);
		expect(Object.keys(format.json_schema.schema['properties'] as object).sort()).toEqual(
			(format.json_schema.schema['required'] as string[]).slice().sort()
		);
		const messages = body['messages'] as { role: string; content: unknown }[];
		expect(messages[0]!.role).toBe('system');
		expect(messages[0]!.content).toMatch(/do not translate/i);
		expect(messages[1]!.role).toBe('user');
		const parts = messages[1]!.content as { type: string; text?: string; image_url?: { url: string } }[];
		expect(parts.find((p) => p.type === 'image_url')?.image_url?.url).toBe(PHOTO);
		expect(parts.some((p) => p.type === 'text')).toBe(true);
	});

	it('posts text as text, with the given title', async () => {
		const f = answering(ANSWER);
		await importWithAi({ kind: 'text', text: 'Ingredientes\n3 ovos', title: 'Bolo da avó' }, AI, f);
		const messages = f.calls[0]!.body['messages'] as { role: string; content: unknown }[];
		const user = JSON.stringify(messages[1]!.content);
		expect(user).toContain('Ingredientes\\n3 ovos');
		expect(user).toContain('Bolo da avó');
		expect(user).not.toContain('image_url');
	});

	it('sends the key only as the Authorization header, and only when it is set', async () => {
		const without = answering(ANSWER);
		await importWithAi({ kind: 'photo', image: PHOTO }, AI, without);
		expect(new Headers(without.calls[0]!.init.headers).has('authorization')).toBe(false);

		const withKey = answering(ANSWER);
		await importWithAi({ kind: 'photo', image: PHOTO }, AI_WITH_KEY, withKey);
		const { url, init } = withKey.calls[0]!;
		expect(new Headers(init.headers).get('authorization')).toBe(`Bearer ${KEY}`);
		expect(url).not.toContain(KEY);
		expect(String(init.body)).not.toContain(KEY);
	});
});

describe('importWithAi: the answer', () => {
	it('maps a valid answer to an ExtractedRecipe, always with the warning to check every field', async () => {
		const { recipe, warning } = await importWithAi({ kind: 'photo', image: PHOTO }, AI, answering(ANSWER));
		expect(recipe).toEqual({
			title: 'Bolo de laranja',
			description: 'Um bolo simples.',
			heroImage: null,
			servings: '8 fatias',
			prepTime: 15,
			cookTime: 40,
			totalTime: null,
			ingredientGroups: [
				{ name: null, items: ['3 ovos', '200 g de açúcar', 'Sal q.b.'] },
				{ name: 'Calda', items: ['1 laranja'] }
			],
			instructionGroups: [{ name: null, items: ['Bata os ovos.', 'Leve ao forno.'] }],
			notesGroups: [{ name: null, items: ['Fica melhor no dia seguinte.'] }],
			sourceUrl: '',
			calories: 320,
			protein: null,
			fat: 12.5,
			carbs: null
		});
		expect(warning).toMatchObject({ code: 'aiCheck' });
	});

	it('fits the answer as every import does (fitExtracted)', async () => {
		const { recipe } = await importWithAi(
			{ kind: 'photo', image: PHOTO },
			AI,
			answering({
				...ANSWER,
				title: '  Bolo\nde  laranja ',
				servings: 'Serves: 4 #bolo',
				ingredientGroups: [{ heading: '  ', lines: ['  3   ovos ', '', '  '] }],
				notes: []
			})
		);
		expect(recipe.title).toBe('Bolo de laranja');
		expect(recipe.servings).toBe('Serves 4 bolo');
		expect(recipe.ingredientGroups).toEqual([{ name: null, items: ['3 ovos'] }]);
		expect(recipe.notesGroups).toEqual([]);
	});

	it('uses the title given with the text over the title of the answer', async () => {
		const { recipe } = await importWithAi({ kind: 'text', text: 'x', title: ' Bolo da avó ' }, AI, answering(ANSWER));
		expect(recipe.title).toBe('Bolo da avó');
		const untitled = await importWithAi({ kind: 'text', text: 'x', title: '' }, AI, answering(ANSWER));
		expect(untitled.recipe.title).toBe('Bolo de laranja');
	});

	it('goes into the form through the US-unit conversion, as every import does (#37)', async () => {
		const { recipe } = await importWithAi(
			{ kind: 'text', text: 'x', title: '' },
			AI,
			answering({ ...ANSWER, ingredientGroups: [{ heading: null, lines: ['1 cup flour'] }], instructionGroups: [{ heading: null, lines: ['Bake at 350°F.'] }] })
		);
		expect(recipe.ingredientGroups[0]!.items).toEqual(['1 cup flour']);
		const form = formFromImport(emptyNewRecipeForm(), recipe);
		expect(form.ingredients).toBe('240 ml flour (1 cup)');
		expect(form.steps).toBe('Bake at 175 °C (350 °F).');
	});

	it('refuses an answer that is not JSON (aiInvalid)', async () => {
		for (const content of ['Here is the recipe: {"title": "x"}', '```json\n{}\n```', '', null]) {
			const e = await importError(importWithAi({ kind: 'photo', image: PHOTO }, AI, answering(content)));
			expect(e.code).toBe('aiInvalid');
			expect(e.status).toBe(502);
		}
	});

	it('refuses a body that is not a chat completion (aiInvalid)', async () => {
		for (const body of ['not json', '{}', '{"choices":[]}', '{"choices":[{"message":{}}]}']) {
			const e = await importError(importWithAi({ kind: 'photo', image: PHOTO }, AI, fakeFetch(() => new Response(body))));
			expect(e.code).toBe('aiInvalid');
		}
	});

	it('refuses an answer of the wrong shape, never a partly filled form (aiInvalid)', async () => {
		const wrong: Record<string, unknown>[] = [
			{ ...ANSWER, ingredientGroups: 'ovos' },
			{ ...ANSWER, ingredientGroups: ['3 ovos'] },
			{ ...ANSWER, ingredientGroups: [{ heading: null, lines: [3] }] },
			{ ...ANSWER, instructionGroups: [{ heading: 1, lines: [] }] },
			{ ...ANSWER, title: null },
			{ ...ANSWER, servings: 8 },
			{ ...ANSWER, prepTime: '15 min' },
			{ ...ANSWER, cookTime: -5 },
			{ ...ANSWER, calories: 2_000_000 },
			{ ...ANSWER, protein: '12 g' },
			{ ...ANSWER, notes: 'x' },
			{ ...ANSWER, title: 'x'.repeat(100_001) },
			{ ...ANSWER, ingredientGroups: Array.from({ length: 1001 }, () => ({ heading: null, lines: [] })) },
			[ANSWER] as unknown as Record<string, unknown>,
			(({ carbs: _carbs, ...rest }) => rest)(ANSWER)
		];
		for (const value of wrong) {
			const e = await importError(importWithAi({ kind: 'photo', image: PHOTO }, AI, answering(value)));
			expect(e.code).toBe('aiInvalid');
		}
	});
});

describe('importWithAi: errors', () => {
	it('answers aiUnavailable for an HTTP error, with the host and never the key', async () => {
		const e = await importError(
			importWithAi({ kind: 'photo', image: PHOTO }, AI_WITH_KEY, fakeFetch(() => new Response(`bad key ${KEY}`, { status: 500 })))
		);
		expect(e.code).toBe('aiUnavailable');
		expect(e.status).toBe(502);
		expect(e.params).toEqual({ host: '192.168.1.20:1234' });
		expect(e.message).toContain('192.168.1.20:1234');
		expect(e.message).toContain('500');
		expect(JSON.stringify([e.message, e.params])).not.toContain(KEY);
	});

	it('answers aiUnavailable when the server cannot be reached', async () => {
		const e = await importError(
			importWithAi(
				{ kind: 'photo', image: PHOTO },
				AI_WITH_KEY,
				fakeFetch(() => {
					throw new TypeError('fetch failed', { cause: new Error(`connect ECONNREFUSED ${KEY}`) });
				})
			)
		);
		expect(e.code).toBe('aiUnavailable');
		expect(e.status).toBe(502);
		expect(JSON.stringify([e.message, e.params])).not.toContain(KEY);
	});

	it('answers aiTimeout when the time limit ends', async () => {
		// The fake waits for the request's own signal, so this checks that the limit is wired.
		const hanging = fakeFetch(
			(call) =>
				new Promise<Response>((_, reject) => {
					const signal = call.init.signal!;
					signal.addEventListener('abort', () => reject(signal.reason), { once: true });
				})
		);
		const e = await importError(importWithAi({ kind: 'photo', image: PHOTO }, AI_WITH_KEY, hanging, 20));
		expect(e.code).toBe('aiTimeout');
		expect(e.status).toBe(504);
		expect(e.params).toEqual({ host: '192.168.1.20:1234' });
		expect(JSON.stringify([e.message, e.params])).not.toContain(KEY);
	});

	it('refuses empty and too long text before it asks the server', async () => {
		const f = answering(ANSWER);
		expect((await importError(importWithAi({ kind: 'text', text: '  ', title: '' }, AI, f))).code).toBe('importTextMissing');
		expect((await importError(importWithAi({ kind: 'text', text: 'x'.repeat(100_001), title: '' }, AI, f))).code).toBe('importTextTooLong');
		expect(f.calls).toHaveLength(0);
	});
});

describe('the importer: AI import', () => {
	let dir: string;
	beforeEach(async () => {
		dir = await mkdtemp(join(tmpdir(), 'dd-ai-'));
	});
	afterEach(async () => {
		await rm(dir, { recursive: true, force: true });
	});

	const start = (env: Record<string, string>, aiFetch?: AiFetch) =>
		startApp({ env: { DISHDOWN_DATA_DIR: dir, ...env }, watch: false, log: capturingLogger(), database: ':memory:', ...(aiFetch ? { aiFetch } : {}) });

	it('refuses AI kinds with aiOff (404) when AI import is not set up, and asks no server', async () => {
		const f = answering(ANSWER);
		const app = await start({}, f);
		try {
			expect(app.importer.aiAvailable).toBe(false);
			for (const input of [{ kind: 'photo' as const, image: PHOTO }, { kind: 'text' as const, text: 'x', title: '' }]) {
				const e = await importError(app.importer.withAi(input));
				expect(e.code).toBe('aiOff');
				expect(e.status).toBe(404);
			}
			expect(f.calls).toHaveLength(0);
		} finally {
			app.close();
		}
	});

	it('reads with the configured endpoint, model and key when AI import is set up', async () => {
		const f = answering(ANSWER);
		const app = await start({ DISHDOWN_AI_URL: 'http://192.168.1.20:1234/v1/', DISHDOWN_AI_MODEL: 'gemma', DISHDOWN_AI_KEY: KEY }, f);
		try {
			expect(app.importer.aiAvailable).toBe(true);
			const result = await app.importer.withAi({ kind: 'photo', image: PHOTO });
			expect(result.recipe.title).toBe('Bolo de laranja');
			expect(f.calls[0]!.url).toBe('http://192.168.1.20:1234/v1/chat/completions');
			expect(f.calls[0]!.body['model']).toBe('gemma');
			expect(new Headers(f.calls[0]!.init.headers).get('authorization')).toBe(`Bearer ${KEY}`);
		} finally {
			app.close();
		}
	});
});
