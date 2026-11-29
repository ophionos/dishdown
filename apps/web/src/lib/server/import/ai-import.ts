/**
 * AI import (#43): reads a recipe from a photo or a text with an
 * OpenAI-compatible `/v1/chat/completions` endpoint that the owner configures
 * (`DISHDOWN_AI_URL`, `DISHDOWN_AI_MODEL`, `DISHDOWN_AI_KEY`; see config.ts).
 *
 * **Decided** (issue #43):
 * - Plain `fetch`, not `fetchPublic`: the endpoint is usually on the local
 *   network, which `safe-fetch` exists to block for URLs from users. The URL
 *   comes only from the server's environment.
 * - The model answers JSON (`response_format` json_schema, strict), not
 *   RecipeMD. The answer is validated here every time, because a server can
 *   ignore the schema. Anything else is `aiInvalid`, never a partly filled form.
 * - The key goes only into the `Authorization` header. It is never logged and
 *   never put in an error or an answer; an error names the host only.
 * - The result goes through `fitExtracted` like every import, and carries the
 *   `aiCheck` warning. The US-unit conversion (#37) runs in the form
 *   (`formFromImport`), as for every import.
 */
import type { ExtractedRecipe, ImportedGroup } from '@dishdown/core';
import type { AiConfig } from '../config.ts';
import { fitExtracted, ImportError, MAX_IMPORT_TEXT, type ImportResult } from './import-service.ts';

/** A vision model on a CPU is slow. The page waits a little longer (150 s). */
export const AI_TIMEOUT_MS = 120_000;
/** Room for a reasoning model: the probe used 368 reasoning tokens of 555. */
export const AI_MAX_TOKENS = 8192;

export type AiFetch = (url: string, init: RequestInit) => Promise<Response>;

export type AiInput = { kind: 'photo'; image: string } | { kind: 'text'; text: string; title: string };

/** The longest string and the most groups or lines that an answer may have; fitExtracted then trims further. */
const MAX_STRING = 20_000;
const MAX_LIST = 1000;
const MAX_NUMBER = 1_000_000;

const nullable = (type: string): { type: string[] } => ({ type: [type, 'null'] });

const GROUPS = {
	type: 'array',
	items: {
		type: 'object',
		properties: { heading: nullable('string'), lines: { type: 'array', items: { type: 'string' } } },
		required: ['heading', 'lines'],
		additionalProperties: false
	}
};

/** The answer's JSON schema: a flat subset of core's ExtractedRecipe. Strict mode needs every property in `required`. */
export const AI_RECIPE_SCHEMA = {
	type: 'object',
	properties: {
		title: { type: 'string' },
		description: nullable('string'),
		servings: nullable('string'),
		prepTime: nullable('integer'),
		cookTime: nullable('integer'),
		totalTime: nullable('integer'),
		ingredientGroups: GROUPS,
		instructionGroups: GROUPS,
		notes: { type: 'array', items: { type: 'string' } },
		calories: nullable('number'),
		protein: nullable('number'),
		fat: nullable('number'),
		carbs: nullable('number')
	},
	required: [
		'title',
		'description',
		'servings',
		'prepTime',
		'cookTime',
		'totalTime',
		'ingredientGroups',
		'instructionGroups',
		'notes',
		'calories',
		'protein',
		'fat',
		'carbs'
	],
	additionalProperties: false
} as const;

const SYSTEM_PROMPT = [
	'You read one recipe from a photo or a text and answer it as JSON that matches the schema.',
	'Rules:',
	'- Keep the language of the source. Do not translate anything.',
	'- Copy amounts and units exactly as written. Do not convert, round or complete them.',
	'- ingredientGroups: one ingredient per item of "lines". instructionGroups: one step per item of "lines", without the step number.',
	'- The section titles of the recipe itself (such as "Ingredients", "Ingredientes", "Method", "Preparação") are not group headings.',
	'- Use a group "heading" only for a sub-section inside the ingredients or the steps (for example "For the sauce"); otherwise null.',
	'- servings: the number of servings or portions as written (for example "4 pessoas", "Serves 8"), wherever the source gives it, also next to a section title.',
	'- Use null for a field that the source does not give. Do not guess.',
	'- Times are whole minutes. Nutrition is per serving: calories in kcal, protein, fat and carbs in grams.',
	'- notes: tips or notes from the source, one per item, or an empty array.'
].join('\n');

interface AiGroup {
	heading: string | null;
	lines: string[];
}

interface AiRecipe {
	title: string;
	description: string | null;
	servings: string | null;
	prepTime: number | null;
	cookTime: number | null;
	totalTime: number | null;
	ingredientGroups: AiGroup[];
	instructionGroups: AiGroup[];
	notes: string[];
	calories: number | null;
	protein: number | null;
	fat: number | null;
	carbs: number | null;
}

const isString = (v: unknown): v is string => typeof v === 'string' && v.length <= MAX_STRING;
const isNullableString = (v: unknown): v is string | null => v === null || isString(v);
const isNullableNumber = (v: unknown): v is number | null =>
	v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= MAX_NUMBER);
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.length <= MAX_LIST && v.every(isString);
const isGroups = (v: unknown): v is AiGroup[] =>
	Array.isArray(v) &&
	v.length <= MAX_LIST &&
	v.every((g) => typeof g === 'object' && g !== null && !Array.isArray(g) && isNullableString(g.heading) && isStrings(g.lines));

/** The answer when it has the schema's shape and types; null for anything else. */
export function parseAiRecipe(value: unknown): AiRecipe | null {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
	const v = value as Record<string, unknown>;
	const ok =
		isString(v['title']) &&
		isNullableString(v['description']) &&
		isNullableString(v['servings']) &&
		isNullableNumber(v['prepTime']) &&
		isNullableNumber(v['cookTime']) &&
		isNullableNumber(v['totalTime']) &&
		isGroups(v['ingredientGroups']) &&
		isGroups(v['instructionGroups']) &&
		isStrings(v['notes']) &&
		isNullableNumber(v['calories']) &&
		isNullableNumber(v['protein']) &&
		isNullableNumber(v['fat']) &&
		isNullableNumber(v['carbs']);
	return ok ? (v as unknown as AiRecipe) : null;
}

function userContent(input: AiInput): unknown {
	if (input.kind === 'photo') {
		return [
			{ type: 'text', text: 'Read the recipe in this photo.' },
			{ type: 'image_url', image_url: { url: input.image } }
		];
	}
	const title = input.title.trim();
	return `Read the recipe in this text.${title ? ` Its title is: ${title}` : ''}\n\n${input.text.trim()}`;
}

/** The body of the chat completion request. Holds no key. */
export function aiRequestBody(input: AiInput, model: string): Record<string, unknown> {
	return {
		model,
		temperature: 0,
		max_tokens: AI_MAX_TOKENS,
		messages: [
			{ role: 'system', content: SYSTEM_PROMPT },
			{ role: 'user', content: userContent(input) }
		],
		response_format: { type: 'json_schema', json_schema: { name: 'recipe', strict: true, schema: AI_RECIPE_SCHEMA } }
	};
}

const minutes = (n: number | null): number | null => (n === null ? null : Math.round(n));
const toGroup = (g: AiGroup): ImportedGroup => ({ name: g.heading, items: g.lines });

function toExtracted(a: AiRecipe): ExtractedRecipe {
	return {
		title: a.title,
		description: a.description ?? '',
		heroImage: null,
		servings: a.servings,
		prepTime: minutes(a.prepTime),
		cookTime: minutes(a.cookTime),
		totalTime: minutes(a.totalTime),
		ingredientGroups: a.ingredientGroups.map((g) => toGroup(g)),
		instructionGroups: a.instructionGroups.map((g) => toGroup(g)),
		notesGroups: a.notes.length > 0 ? [{ name: null, items: a.notes }] : [],
		sourceUrl: '',
		calories: a.calories,
		protein: a.protein,
		fat: a.fat,
		carbs: a.carbs
	};
}

const invalid = (): ImportError =>
	new ImportError('aiInvalid', 'The answer of the AI server was not a recipe. Try again, or use "Read text".', 502);

/** A failed request as an ImportError. Names the host only: never the key, never the server's own text. */
function requestFailed(e: unknown, host: string): ImportError {
	const name = (e as { name?: unknown } | null)?.name;
	if (name === 'TimeoutError' || name === 'AbortError') {
		return new ImportError('aiTimeout', `The AI server (${host}) took too long to answer.`, 504, { host });
	}
	return new ImportError('aiUnavailable', `The AI server (${host}) did not answer. Check that it runs, then try again.`, 502, { host });
}

/** Reads a recipe with the configured endpoint. Throws an ImportError for every failure. */
export async function importWithAi(
	input: AiInput,
	ai: AiConfig,
	fetcher: AiFetch = fetch,
	timeoutMs: number = AI_TIMEOUT_MS
): Promise<ImportResult> {
	if (input.kind === 'text') {
		const trimmed = input.text.trim();
		if (!trimmed) throw new ImportError('importTextMissing', 'Paste the recipe text first.', 400);
		if (trimmed.length > MAX_IMPORT_TEXT) throw new ImportError('importTextTooLong', 'The text is too long.', 413);
	}
	const host = new URL(ai.url).host;
	const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json' };
	if (ai.key) headers['authorization'] = `Bearer ${ai.key}`;

	let status: number;
	let text: string;
	try {
		const res = await fetcher(`${ai.url}/chat/completions`, {
			method: 'POST',
			headers,
			body: JSON.stringify(aiRequestBody(input, ai.model)),
			signal: AbortSignal.timeout(timeoutMs)
		});
		status = res.status;
		// The time limit covers the body too.
		text = await res.text();
	} catch (e) {
		throw requestFailed(e, host);
	}
	if (status < 200 || status > 299) {
		throw new ImportError('aiUnavailable', `The AI server (${host}) answered HTTP ${status}.`, 502, { host });
	}

	let content: unknown;
	try {
		content = (JSON.parse(text) as { choices?: { message?: { content?: unknown } }[] }).choices?.[0]?.message?.content;
	} catch {
		throw invalid();
	}
	if (typeof content !== 'string') throw invalid();
	let parsed: unknown;
	try {
		parsed = JSON.parse(content);
	} catch {
		throw invalid();
	}
	const answer = parseAiRecipe(parsed);
	if (!answer) throw invalid();

	const extracted = toExtracted(answer);
	const title = input.kind === 'text' ? input.title.trim() : '';
	const recipe = fitExtracted(title ? { ...extracted, title } : extracted, null);
	return {
		recipe,
		warning: { message: 'An AI model read this recipe. It can make mistakes: check every field before you save.', code: 'aiCheck' }
	};
}
