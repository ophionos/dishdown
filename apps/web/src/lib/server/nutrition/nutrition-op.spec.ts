import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NutritionFood, NutritionTable } from '@dishdown/core';
import type { NutritionAnswer, NutritionOp, NutritionSearchAnswer, NutritionSourcesData } from '#lib/nutrition-types.ts';
import { startApp, type AppState } from '../app-state.ts';
import { capturingLogger, EXAMPLES_DATA_DIR } from '../test-helpers.ts';
import { applyNutritionOp } from './nutrition-op.ts';
import { NutritionError } from './nutrition-store.ts';

const ARROZ = 'Arroz de tomate com ovo.md';
const REF_NOTE = 'Teste referência.md';

let dir: string;
let app: AppState;

function food(id: string, name: string, v: [number, number, number, number, number | null, number], raw: boolean | null = null): NutritionFood {
	const [energyKcal, protein, fat, carbs, fibre, salt] = v;
	return { id, name, group: 'g', raw, per100g: { energyKcal, protein, fat, carbs, fibre, salt } };
}

function table(source: string, title: string, foods: NutritionFood[]): NutritionTable {
	return { format: 1, source, title, version: 'v1', language: 'pt-PT', attribution: `Fonte: ${title}`, foods };
}

const TEST_A = table('test-a', 'Tabela A', [
	food('a-arroz', 'Arroz carolino cru', [350, 7, 0.5, 78, 1, 0], true),
	food('a-tomate', 'Tomate pelado', [20, 1, 0.2, 3, 1, 0.1]),
	food('a-ovo', 'Ovo cru', [150, 12, 10, 0.5, null, 0.3], true),
	food('a-azeite', 'Azeite virgem extra', [900, 0, 100, 0, 0, 0]),
	food('a-alho', 'Alho cru', [120, 6, 0.5, 25, 2, 0], true),
	food('a-atum', 'Atum em conserva', [200, 25, 10, 0, 0, 1])
]);

const TEST_B = table('test-b', 'Table B', [
	food('b-onion', 'Cebola crua', [40, 1, 0.1, 9, 2, 0], true),
	food('b-tomato', 'Tomate em lata', [30, 1, 0.3, 5, 1, 0.5]),
	food('b-azeite', 'Azeite', [900, 0, 100, 0, 0, 0]),
	food('b-agua', 'Água da torneira', [0, 0, 0, 0, 0, 0])
]);

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), 'dd-nutop-'));
	await cp(EXAMPLES_DATA_DIR, dir, { recursive: true, filter: (src) => !src.endsWith('.db') });
	await mkdir(join(dir, 'nutrition'));
	await writeFile(join(dir, 'nutrition', 'test-a.json'), JSON.stringify(TEST_A));
	await writeFile(join(dir, 'nutrition', 'test-b.json'), JSON.stringify(TEST_B));
	await writeFile(
		join(dir, 'recipes', REF_NOTE),
		['---', 'servings: 2', '---', '# Teste referência', '', '---', '', '- *1* [[Arroz de tomate com ovo]]', '- *2 latas* de atum', '', '---', '', '1. Misture.', ''].join('\n')
	);
	app = await startApp({
		env: { DISHDOWN_DATA_DIR: dir, DISHDOWN_LOCALE: 'pt-PT' },
		watch: false,
		log: capturingLogger(),
		database: ':memory:',
		shippedNutrition: {}
	});
});

afterEach(async () => {
	app.close();
	await rm(dir, { recursive: true, force: true });
});

const run = (op: NutritionOp) => applyNutritionOp(app, op);
const estimateOf = async (path = ARROZ) => (await run({ op: 'estimate', path })) as NutritionAnswer;

async function codeOf(op: NutritionOp): Promise<string> {
	try {
		await run(op);
	} catch (e) {
		if (e instanceof NutritionError) return e.code;
		throw e;
	}
	throw new Error('not refused');
}

/** The confirmed matches the specs share. */
async function mapCommon(): Promise<void> {
	await run({ op: 'map', key: 'arroz carolino', source: 'test-a', id: 'a-arroz' });
	await run({ op: 'map', key: 'tomate pelado', source: 'test-a', id: 'a-tomate' });
	await run({ op: 'map', key: 'tomate pelado', source: 'test-b', id: 'b-tomato' });
	await run({ op: 'map', key: 'cebola', source: 'test-b', id: 'b-onion' });
	await run({ op: 'map', key: 'ovos', source: 'test-a', id: 'a-ovo' });
	await run({ op: 'map', key: 'água a ferver', source: 'test-b', id: 'b-agua' });
}

describe('POST /api/nutrition: estimate', () => {
	beforeEach(async () => {
		await run({ op: 'sources', order: ['test-a', 'test-b'] });
	});

	it('lists every line with its status, and counts only the lines with an amount, grams and a food', async () => {
		await mapCommon();
		await run({ op: 'weight', key: 'ovos', unit: '', grams: 60 }); // the user's weight comes before the built-in 55 g
		const a = await estimateOf();
		expect(a.lines.map((l) => [l.key, l.status, l.source, l.food?.id ?? null, l.grams])).toEqual([
			['cebola', 'counted', 'test-b', 'b-onion', 150], // only test-b has it: the next source
			['alho', 'noMatch', null, null, 10],
			['azeite', 'noMatch', null, null, 27.4], // 30 ml at 216 g per 236.588 ml cup (USDA SR Legacy)
			['tomate pelado', 'counted', 'test-a', 'a-tomate', 400], // test-a comes first
			['arroz carolino', 'counted', 'test-a', 'a-arroz', 250],
			['água a ferver', 'noGrams', 'test-b', 'b-agua', null],
			['ovos', 'counted', 'test-a', 'a-ovo', 240],
			['sal', 'noAmount', null, null, null],
			['salsa', 'noAmount', null, null, null]
		]);
		expect(a.servings).toBe(4);
		expect(a.total).toMatchObject({ energyKcal: 1375, fibre: 9.5 });
		expect(a.total.protein).toBeCloseTo(51.8, 5);
		expect(a.perServing).toMatchObject({ energyKcal: 344 });
		expect(a.incomplete).toEqual(['fibre']);
		expect(a.mappingInvalid).toBe(false);
	});

	it('gives the unit of each line, and whether it is a volume', async () => {
		const a = await estimateOf();
		expect(a.lines.map((l) => [l.key, l.unit, l.volume])).toEqual([
			['cebola', '', false],
			['alho', 'dente', false],
			['azeite', 'c. sopa', true],
			['tomate pelado', 'g', false],
			['arroz carolino', 'g', false],
			['água a ferver', 'ml', true],
			['ovos', '', false],
			['sal', '', false],
			['salsa', '', false]
		]);
	});

	it('proposes up to 5 foods per enabled source for a line with no match, and does not count them', async () => {
		await mapCommon();
		const a = await estimateOf();
		const azeite = a.lines.find((l) => l.key === 'azeite')!;
		expect(azeite.proposals.map((p) => [p.source, p.food.id])).toEqual([
			['test-a', 'a-azeite'],
			['test-b', 'b-azeite']
		]);
		expect(a.lines.find((l) => l.key === 'alho')!.proposals.map((p) => p.food.id)).toEqual(['a-alho']);
		expect(a.lines.find((l) => l.key === 'cebola')!.proposals).toEqual([]);
		expect(a.lines.find((l) => l.key === 'sal')!.proposals).toEqual([]);
	});

	it('gives the attribution of the sources used, and the enabled sources', async () => {
		await mapCommon();
		const a = await estimateOf();
		expect(a.sources).toEqual([
			{ id: 'test-b', title: 'Table B', version: 'v1', attribution: 'Fonte: Table B' },
			{ id: 'test-a', title: 'Tabela A', version: 'v1', attribution: 'Fonte: Tabela A' }
		]);
		expect(a.enabled.map((s) => s.id)).toEqual(['test-a', 'test-b']);
	});

	it('follows the source order, and a disabled source gives no match', async () => {
		await mapCommon();
		await run({ op: 'sources', order: ['test-b', 'test-a'] });
		let a = await estimateOf();
		expect(a.lines.find((l) => l.key === 'tomate pelado')).toMatchObject({ source: 'test-b', food: { id: 'b-tomato' } });
		await run({ op: 'sources', order: ['test-a'] });
		a = await estimateOf();
		expect(a.lines.find((l) => l.key === 'cebola')?.status).toBe('noMatch');
		expect(a.enabled.map((s) => s.id)).toEqual(['test-a']);
	});

	it('expands a recipe reference, and counts a line once the user gives grams per its unit', async () => {
		await mapCommon();
		await run({ op: 'map', key: 'atum', source: 'test-a', id: 'a-atum' });
		let a = await estimateOf(REF_NOTE);
		expect(a.servings).toBe(2);
		expect(a.lines.map((l) => l.key)).toEqual([
			'cebola',
			'alho',
			'azeite',
			'tomate pelado',
			'arroz carolino',
			'água a ferver',
			'ovos',
			'sal',
			'salsa',
			'atum'
		]);
		const atum = a.lines.at(-1)!;
		expect(atum).toMatchObject({ status: 'noGrams', grams: null, volume: false });
		await run({ op: 'weight', key: atum.key, unit: atum.unit, grams: 120 });
		a = await estimateOf(REF_NOTE);
		expect(a.lines.at(-1)).toMatchObject({ key: 'atum', status: 'counted', grams: 240 });
		expect(a.lines.find((l) => l.key === 'ovos')?.grams).toBe(220); // the built-in weight
	});

	it('removes a match and a weight again', async () => {
		await mapCommon();
		await run({ op: 'weight', key: 'ovos', unit: '', grams: 60 });
		expect(await run({ op: 'unmap', key: 'tomate pelado', source: 'test-a' })).toEqual({ ok: true });
		expect(await run({ op: 'weight', key: 'ovos', unit: '', grams: null })).toEqual({ ok: true });
		const a = await estimateOf();
		expect(a.lines.find((l) => l.key === 'tomate pelado')).toMatchObject({ source: 'test-b' });
		expect(a.lines.find((l) => l.key === 'ovos')?.grams).toBe(220);
		const file = JSON.parse(await readFile(join(dir, 'nutrition', 'mapping.json'), 'utf8'));
		expect(file.foods['tomate pelado']).toEqual([{ source: 'test-b', id: 'b-tomato' }]);
		expect(file.weights).toEqual([]);
	});

	it('counts nothing from a mapping.json that does not validate, and says so', async () => {
		await mapCommon();
		await writeFile(join(dir, 'nutrition', 'mapping.json'), '{ "format": 2 }');
		const a = await estimateOf();
		expect(a.mappingInvalid).toBe(true);
		expect(a.lines.filter((l) => l.status === 'counted')).toEqual([]);
		expect(await codeOf({ op: 'map', key: 'cebola', source: 'test-b', id: 'b-onion' })).toBe('nutritionMappingInvalid');
	});

	it('refuses a note that is not in the index', async () => {
		expect(await codeOf({ op: 'estimate', path: 'Nada.md' })).toBe('recipeNotFound');
	});
});

describe('POST /api/nutrition: search, map and sources', () => {
	it('searches one source, at most 20 foods', async () => {
		const a = (await run({ op: 'search', source: 'test-a', query: 'arroz' })) as NutritionSearchAnswer;
		expect(a.candidates.map((f) => f.id)).toEqual(['a-arroz']);
		expect(a.candidates[0]).toMatchObject({ name: 'Arroz carolino cru', group: 'g', raw: true, per100g: { energyKcal: 350 } });
		expect(await codeOf({ op: 'search', source: 'usda-sr', query: 'rice' })).toBe('nutritionSourceUnknown');
	});

	it('refuses a match with an unknown source or food id', async () => {
		expect(await codeOf({ op: 'map', key: 'arroz', source: 'nope', id: 'a-arroz' })).toBe('nutritionSourceUnknown');
		expect(await codeOf({ op: 'map', key: 'arroz', source: 'test-a', id: 'b-onion' })).toBe('nutritionFoodUnknown');
	});

	it('saves the source order and answers the settings view', async () => {
		const a = (await run({ op: 'sources', order: ['test-b'] })) as NutritionSourcesData;
		expect(a.sources.map((s) => [s.id, s.enabled, s.origin, s.foods])).toEqual([
			['test-b', true, 'data', 4],
			['test-a', false, 'data', 6]
		]);
		expect(await codeOf({ op: 'sources', order: ['usda-sr'] })).toBe('nutritionSourceUnknown');
	});
});
