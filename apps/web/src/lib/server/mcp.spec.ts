import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { startApp, type AppState } from './app-state.ts';
import { handleMcp, MCP_TOOLS, type McpContext } from './mcp.ts';
import { allFeaturesOn } from '#lib/feature-types.ts';
import { capturingLogger, EXAMPLES_DATA_DIR, note, startNotesApp } from './test-helpers.ts';

let app: AppState;
let ctx: McpContext;

beforeEach(async () => {
	app = await startApp({
		env: { DISHDOWN_DATA_DIR: EXAMPLES_DATA_DIR, DISHDOWN_LOCALE: 'pt-PT' },
		watch: false,
		log: capturingLogger(),
		database: ':memory:'
	});
	ctx = {
		grocery: app.grocery,
		plan: app.plan,
		pantry: app.pantry,
		index: app.index,
		locale: 'pt-PT',
		origin: 'https://food.example',
		userId: 'Assistant',
		canWrite: true,
		today: '2026-11-29'
	};
});

afterEach(() => app.close());

let nextId = 1;
async function rpcOn(c: McpContext, method: string, params?: unknown) {
	const answer = await handleMcp(JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }), c);
	return answer.body as { result?: any; error?: { code: number; message: string } };
}
function rpc(method: string, params?: unknown) {
	return rpcOn(ctx, method, params);
}
async function toolNames(): Promise<string[]> {
	return ((await rpc('tools/list')).result.tools as { name: string }[]).map((t) => t.name);
}

const LIST_TOOLS = ['get_shopping_list', 'add_shopping_item', 'check_shopping_item', 'add_recipe_to_list', 'add_planned_meals_to_list'];
const PLAN_TOOLS = ['get_meal_plan', 'add_meal', 'move_meal', 'remove_meal'];
const PANTRY_TOOLS = ['get_pantry', 'add_pantry_item', 'remove_pantry_item'];
const RECIPE_TOOLS = ['search_recipes', 'get_recipe'];

describe('handleMcp', () => {
	it('initializes with the asked version, or the newest it knows', async () => {
		expect((await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {} })).result).toMatchObject({
			protocolVersion: '2025-03-26',
			capabilities: { tools: { listChanged: false } },
			serverInfo: { name: 'dishdown' }
		});
		const newest = await rpc('initialize', { protocolVersion: '2099-01-01' });
		expect(newest.result.protocolVersion).toBe('2025-06-18');
		expect(newest.result.instructions).toContain('pantry');
	});

	it('reports the app version from package.json (#126)', async () => {
		const pkg = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')) as { version: string };
		expect((await rpc('initialize', {})).result.serverInfo.version).toBe(pkg.version);
	});

	it('answers 202 with no body to a notification', async () => {
		expect(await handleMcp(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }), ctx)).toEqual({ status: 202, body: null });
	});

	it('refuses broken messages with JSON-RPC errors', async () => {
		expect(await handleMcp('{', ctx)).toMatchObject({ status: 400, body: { error: { code: -32700 } } });
		expect(await handleMcp('[]', ctx)).toMatchObject({ status: 400, body: { error: { code: -32600 } } });
		expect(await handleMcp('{"id":1,"method":"ping"}', ctx)).toMatchObject({ status: 400, body: { error: { code: -32600 } } });
		expect((await rpc('resources/list')).error!.code).toBe(-32601);
		expect((await rpc('tools/call', { name: 'nope' })).error!.code).toBe(-32602);
		expect((await rpc('ping')).result).toEqual({});
	});

	it('lists the fourteen tools with object schemas', async () => {
		const tools = (await rpc('tools/list')).result.tools as { name: string; inputSchema: { type: string } }[];
		expect(tools.map((t) => t.name)).toEqual([
			'get_shopping_list',
			'add_shopping_item',
			'check_shopping_item',
			'add_recipe_to_list',
			'add_planned_meals_to_list',
			'get_meal_plan',
			'add_meal',
			'move_meal',
			'remove_meal',
			'get_pantry',
			'add_pantry_item',
			'remove_pantry_item',
			'search_recipes',
			'get_recipe'
		]);
		for (const t of tools) expect(t.inputSchema.type).toBe('object');
		expect(MCP_TOOLS).toHaveLength(14);
	});

	it('marks the plan write tools as writes, and only remove_meal as destructive (#125)', async () => {
		const tools = (await rpc('tools/list')).result.tools as { name: string; annotations: Record<string, boolean> }[];
		const hints = (name: string) => tools.find((t) => t.name === name)!.annotations;
		expect(hints('add_meal')).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: false });
		expect(hints('move_meal')).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: true });
		expect(hints('remove_meal')).toMatchObject({ readOnlyHint: false, destructiveHint: true, idempotentHint: false });
	});

	it('marks the list add and pantry tools (#125)', async () => {
		const tools = (await rpc('tools/list')).result.tools as { name: string; annotations: Record<string, boolean> }[];
		const hints = (name: string) => tools.find((t) => t.name === name)!.annotations;
		expect(hints('add_recipe_to_list')).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: true });
		expect(hints('add_planned_meals_to_list')).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: true });
		expect(hints('get_pantry')).toMatchObject({ readOnlyHint: true, idempotentHint: true });
		expect(hints('add_pantry_item')).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: false });
		expect(hints('remove_pantry_item')).toMatchObject({ readOnlyHint: false, destructiveHint: true, idempotentHint: false });
	});

	it('leaves out the list tools while the list is off (#124)', async () => {
		ctx.features = { ...allFeaturesOn(), list: false };
		expect(await toolNames()).toEqual([...PLAN_TOOLS, ...PANTRY_TOOLS, ...RECIPE_TOOLS]);
		const unknown = (await rpc('tools/call', { name: 'nope' })).error!;
		const off = (await rpc('tools/call', { name: 'get_shopping_list' })).error!;
		expect(off.code).toBe(unknown.code);
		expect((await rpc('tools/call', { name: 'add_shopping_item', arguments: { text: 'milk' } })).error!.code).toBe(-32602);
		expect((await rpc('tools/call', { name: 'add_recipe_to_list', arguments: { recipe: 'sopa-de-legumes' } })).error!.code).toBe(-32602);
		expect(app.grocery.list().items).toHaveLength(0);
	});

	it('leaves out the meal plan tools, and the planned range on the list, while the plan is off (#124)', async () => {
		ctx.features = { ...allFeaturesOn(), plan: false };
		expect(await toolNames()).toEqual([
			'get_shopping_list',
			'add_shopping_item',
			'check_shopping_item',
			'add_recipe_to_list',
			...PANTRY_TOOLS,
			...RECIPE_TOOLS
		]);
		expect((await rpc('tools/call', { name: 'get_meal_plan' })).error!.code).toBe(-32602);
		expect((await rpc('tools/call', { name: 'add_meal', arguments: { date: '2026-11-30', label: 'Pizza' } })).error!.code).toBe(-32602);
		expect((await rpc('tools/call', { name: 'move_meal', arguments: { id: 1, date: '2026-11-30' } })).error!.code).toBe(-32602);
		expect((await rpc('tools/call', { name: 'remove_meal', arguments: { id: 1 } })).error!.code).toBe(-32602);
		expect((await rpc('tools/call', { name: 'add_planned_meals_to_list', arguments: { from: '2026-11-30', to: '2026-12-01' } })).error!.code).toBe(-32602);
		expect(app.plan.range('2026-11-01', '2026-12-31').entries).toHaveLength(0);
	});

	it('leaves out the pantry tools while the pantry is off (#124)', async () => {
		ctx.features = { ...allFeaturesOn(), pantry: false };
		expect(await toolNames()).toEqual([...LIST_TOOLS, ...PLAN_TOOLS, ...RECIPE_TOOLS]);
		expect((await rpc('tools/call', { name: 'get_pantry' })).error!.code).toBe(-32602);
		expect((await rpc('tools/call', { name: 'add_pantry_item', arguments: { text: 'arroz' } })).error!.code).toBe(-32602);
		expect((await rpc('tools/call', { name: 'remove_pantry_item', arguments: { line: 0, text: '- arroz' } })).error!.code).toBe(-32602);
	});

	it('adds, moves and removes a meal through the plan store, with the token name (#125)', async () => {
		const events: number[] = [];
		app.plan.subscribe((r) => events.push(r));
		const added = (
			await rpc('tools/call', {
				name: 'add_meal',
				arguments: { date: '2026-11-30', mealType: 'ALMOCO', recipe: 'sopa-de-legumes', scale: 2 }
			})
		).result;
		expect(added.isError).toBeUndefined();
		expect(added.structuredContent.meal).toMatchObject({
			date: '2026-11-30',
			mealType: 'Almoço',
			title: 'Sopa de legumes',
			servingsScale: 2,
			leftovers: false
		});
		expect(JSON.parse(added.content[0].text)).toEqual(added.structuredContent);
		expect(events.length).toBeGreaterThan(0);
		const id = added.structuredContent.meal.id as number;
		expect(app.plan.entryView(id)).toMatchObject({ id, date: '2026-11-30' });

		const moved = (await rpc('tools/call', { name: 'move_meal', arguments: { id, date: '2026-12-01', mealType: 'Jantar' } })).result;
		expect(moved.structuredContent.meal).toMatchObject({ id, date: '2026-12-01', mealType: 'Jantar' });

		const removed = (await rpc('tools/call', { name: 'remove_meal', arguments: { id } })).result;
		expect(removed.structuredContent).toEqual({ removed: { id, title: 'Sopa de legumes', date: '2026-12-01' } });
		expect(app.plan.entryView(id)).toBeNull();
	});

	it('answers a refused plan write as a tool error', async () => {
		const both = (await rpc('tools/call', { name: 'add_meal', arguments: { date: '2026-11-30', recipe: 'sopa-de-legumes', label: 'x' } })).result;
		expect(both.isError).toBe(true);
		expect((await rpc('tools/call', { name: 'add_meal', arguments: { date: '2026-11-30', recipe: 'nada' } })).result.isError).toBe(true);
		const gone = (await rpc('tools/call', { name: 'remove_meal', arguments: { id: 999 } })).result;
		expect(gone.isError).toBe(true);
		expect(gone.content[0].text).toBe('No meal in the plan has this id.');
	});

	it('gives a read token only the read tools, and refuses a write tool (#125)', async () => {
		ctx.canWrite = false;
		expect(await toolNames()).toEqual(['get_shopping_list', 'get_meal_plan', 'get_pantry', 'search_recipes', 'get_recipe']);
		const r = (await rpc('tools/call', { name: 'add_shopping_item', arguments: { text: 'milk' } })).result;
		expect(r.isError).toBe(true);
		expect(r.content[0].text).toMatch(/only read/);
		expect(app.grocery.list().items).toHaveLength(0);
		expect((await rpc('tools/call', { name: 'get_shopping_list' })).result.isError).toBeUndefined();
		expect((await rpc('tools/call', { name: 'get_pantry' })).result.isError).toBeUndefined();
		const meal = (await rpc('tools/call', { name: 'add_meal', arguments: { date: '2026-11-30', label: 'Pizza' } })).result;
		expect(meal.isError).toBe(true);
		expect(meal.content[0].text).toMatch(/only read/);
		expect(app.plan.range('2026-11-01', '2026-12-31').entries).toHaveLength(0);
		for (const name of ['add_recipe_to_list', 'add_planned_meals_to_list', 'add_pantry_item', 'remove_pantry_item']) {
			const refused = (await rpc('tools/call', { name, arguments: {} })).result;
			expect(refused.isError, name).toBe(true);
			expect(refused.content[0].text, name).toMatch(/only read/);
		}
	});

	it('adds and checks off an item through the same store, with the token name', async () => {
		const added = (await rpc('tools/call', { name: 'add_shopping_item', arguments: { text: '2 kg batatas' } })).result;
		expect(added.isError).toBeUndefined();
		const key = added.structuredContent.items[0].key as string;
		expect(JSON.parse(added.content[0].text)).toEqual(added.structuredContent);

		const checked = (await rpc('tools/call', { name: 'check_shopping_item', arguments: { key, checked: true } })).result;
		expect(checked.structuredContent.items[0]).toMatchObject({ text: '2 kg batatas', checked: true, checkedBy: 'Assistant' });
		expect(app.grocery.list().items[0]!.checkedBy).toBe('Assistant');
	});

	it('adds a recipe to the list without its staples, and replaces it at another scale (#125)', async () => {
		const first = (await rpc('tools/call', { name: 'add_recipe_to_list', arguments: { recipe: 'sopa-de-legumes' } })).result;
		expect(first.isError).toBeUndefined();
		const names = (first.structuredContent.items as { name: string }[]).map((i) => i.name);
		expect(names).toContain('Cenoura');
		expect(names).not.toContain('Sal');
		const withStaples = (await rpc('tools/call', { name: 'add_recipe_to_list', arguments: { recipe: 'sopa-de-legumes', includeStaples: true } })).result;
		expect((withStaples.structuredContent.items as { name: string }[]).map((i) => i.name)).toContain('Sal');
		const doubled = (await rpc('tools/call', { name: 'add_recipe_to_list', arguments: { recipe: 'sopa-de-legumes', scale: 2 } })).result;
		const carrots = (doubled.structuredContent.items as { name: string; quantity: number | null }[]).filter((i) => i.name === 'Cenoura');
		expect(carrots).toEqual([expect.objectContaining({ quantity: 2 })]);
		expect((await rpc('tools/call', { name: 'add_recipe_to_list', arguments: { recipe: 'nada' } })).result.isError).toBe(true);
		expect((await rpc('tools/call', { name: 'add_recipe_to_list', arguments: { recipe: 'sopa-de-legumes', scale: 0 } })).result.isError).toBe(true);
	});

	it('adds the planned meals of a range to the list (#125)', async () => {
		await rpc('tools/call', { name: 'add_meal', arguments: { date: '2026-11-30', recipe: 'sopa-de-legumes' } });
		const r = (await rpc('tools/call', { name: 'add_planned_meals_to_list', arguments: { from: '2026-11-30', to: '2026-12-02' } })).result;
		expect(r.isError).toBeUndefined();
		expect(r.structuredContent.skipped).toEqual([]);
		expect((r.structuredContent.items as { name: string }[]).map((i) => i.name)).toContain('Cenoura');
		const bad = (await rpc('tools/call', { name: 'add_planned_meals_to_list', arguments: { from: '2026-12-02', to: '2026-11-30' } })).result;
		expect(bad.isError).toBe(true);
	});

	it('answers a refused call as a tool error, not a protocol error', async () => {
		const r = (await rpc('tools/call', { name: 'check_shopping_item', arguments: { key: 'nada', checked: true } })).result;
		expect(r.isError).toBe(true);
		expect(r.content[0].text).toContain('No item');
		expect((await rpc('tools/call', { name: 'get_meal_plan', arguments: { from: 'ontem' } })).result.isError).toBe(true);
	});

	it('refuses a plan date that is not text, instead of answering the default range (#227)', async () => {
		const plan = (args: unknown) => rpc('tools/call', { name: 'get_meal_plan', arguments: args }).then((a) => a.result);
		for (const from of [20261224, 0, false, ['2026-12-24'], {}]) {
			const r = await plan({ from });
			expect(r.isError).toBe(true);
			expect(r.content[0].text).toContain('"from"');
		}
		const to = await plan({ from: '2026-12-24', to: 20261225 });
		expect(to.isError).toBe(true);
		expect(to.content[0].text).toContain('"to"');
		// Absent, null and empty still mean the default.
		for (const args of [{}, { from: null, to: null }, { from: '' }]) expect((await plan(args)).isError).toBeUndefined();
	});

	it('marks the recipe tools as read-only and keeps them with every feature off, for a read token', async () => {
		ctx.canWrite = false;
		ctx.features = { ...allFeaturesOn(), list: false, plan: false, pantry: false };
		const tools = (await rpc('tools/list')).result.tools as { name: string; annotations: { readOnlyHint: boolean; idempotentHint: boolean } }[];
		expect(tools.map((t) => t.name)).toEqual(['search_recipes', 'get_recipe']);
		for (const t of tools) expect(t.annotations).toMatchObject({ readOnlyHint: true, idempotentHint: true });
		expect((await rpc('tools/call', { name: 'get_recipe', arguments: { slug: 'sopa-de-legumes' } })).result.isError).toBeUndefined();
	});

	it('searches recipes and reads one', async () => {
		const found = (await rpc('tools/call', { name: 'search_recipes', arguments: { query: 'sopa', tags: ['vegan'], ingredients: ['cenoura'], limit: 5 } })).result;
		expect(found.isError).toBeUndefined();
		expect(found.structuredContent).toMatchObject({
			locale: 'pt-PT',
			total: 1,
			recipes: [{ title: 'Sopa de legumes', slug: 'sopa-de-legumes', url: 'https://food.example/recipes/sopa-de-legumes' }]
		});
		expect(JSON.parse(found.content[0].text)).toEqual(found.structuredContent);
		expect((await rpc('tools/call', { name: 'search_recipes', arguments: {} })).result.structuredContent.total).toBe(5);

		const one = (await rpc('tools/call', { name: 'get_recipe', arguments: { slug: 'sopa-de-legumes' } })).result;
		expect(one.structuredContent).toMatchObject({ title: 'Sopa de legumes', servings: 6 });
		expect(one.structuredContent.ingredientGroups[0].items).toHaveLength(7);
	});

	it('answers a bad recipe call as a tool error', async () => {
		const missing = (await rpc('tools/call', { name: 'get_recipe', arguments: { slug: 'nada' } })).result;
		expect(missing.isError).toBe(true);
		expect(missing.content[0].text).toBe('No recipe has this slug.');
		expect((await rpc('tools/call', { name: 'get_recipe', arguments: {} })).result.isError).toBe(true);
		expect((await rpc('tools/call', { name: 'search_recipes', arguments: { limit: 0 } })).result.isError).toBe(true);
		expect((await rpc('tools/call', { name: 'search_recipes', arguments: { tags: 'Food' } })).result.isError).toBe(true);
	});

	it('reads the plan from today by default', async () => {
		const r = (await rpc('tools/call', { name: 'get_meal_plan', arguments: {} })).result;
		expect(r.structuredContent).toMatchObject({ from: '2026-11-29', to: '2026-12-05', meals: [] });
	});
});

describe('handleMcp: pantry tools (#125)', () => {
	const PANTRY = '# Despensa\r\n\r\n- Azeite\r\n\r\n## Congelador\r\n\r\n- *500 g* arroz\r\n';
	let notes: Awaited<ReturnType<typeof startNotesApp>>;
	let pctx: McpContext;
	let file: string;

	beforeEach(async () => {
		notes = await startNotesApp({ 'Nota.md': note(['- *1* ovo']) });
		file = join(notes.dir, 'pantry.md');
		await writeFile(file, PANTRY);
		await notes.app.pantry.reload();
		const a = notes.app;
		pctx = { grocery: a.grocery, plan: a.plan, pantry: a.pantry, index: a.index, locale: 'pt-PT', origin: 'https://food.example', userId: 'Assistant', canWrite: true };
	});

	afterEach(() => notes.cleanup());

	it('reads, adds and removes a line, and keeps the CRLF line breaks', async () => {
		const read = (await rpcOn(pctx, 'tools/call', { name: 'get_pantry' })).result;
		expect(read.structuredContent.groups.map((g: { heading: string | null }) => g.heading)).toEqual([null, 'Congelador']);
		expect(read.structuredContent.groups[1].items).toEqual([{ line: 6, text: '- *500 g* arroz', amount: '500 g', name: 'arroz' }]);

		const added = (await rpcOn(pctx, 'tools/call', { name: 'add_pantry_item', arguments: { text: '*1 kg* ervilhas', group: 'CONGELADOR' } })).result;
		expect(added.isError).toBeUndefined();
		expect(added.structuredContent.groups[1].items.map((i: { text: string }) => i.text)).toEqual(['- *500 g* arroz', '- *1 kg* ervilhas']);
		const after = await readFile(file, 'utf8');
		expect(after).toContain('- *1 kg* ervilhas\r\n');
		expect(after.replace(/\r\n/g, '')).not.toContain('\n');

		const removed = (await rpcOn(pctx, 'tools/call', { name: 'remove_pantry_item', arguments: { line: 6, text: '- *500 g* arroz' } })).result;
		expect(removed.isError).toBeUndefined();
		expect(await readFile(file, 'utf8')).toBe('# Despensa\r\n\r\n- Azeite\r\n\r\n## Congelador\r\n\r\n- *1 kg* ervilhas\r\n');
	});

	it('refuses a stale line and an unknown group as tool errors, and changes nothing', async () => {
		const stale = (await rpcOn(pctx, 'tools/call', { name: 'remove_pantry_item', arguments: { line: 6, text: '- *400 g* arroz' } })).result;
		expect(stale.isError).toBe(true);
		expect(stale.content[0].text).toBe('The pantry changed since it was read. Read it again.');
		const group = (await rpcOn(pctx, 'tools/call', { name: 'add_pantry_item', arguments: { text: 'sal', group: 'Garagem' } })).result;
		expect(group.isError).toBe(true);
		expect(group.content[0].text).toContain('"Congelador"');
		expect(await readFile(file, 'utf8')).toBe(PANTRY);
	});
});
