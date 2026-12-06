import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { startApp, type AppState } from './app-state.ts';
import { handleMcp, MCP_TOOLS, type McpContext } from './mcp.ts';
import { allFeaturesOn } from '#lib/feature-types.ts';
import { capturingLogger, EXAMPLES_DATA_DIR } from './test-helpers.ts';

let app: AppState;
let ctx: McpContext;

beforeEach(async () => {
	app = await startApp({
		env: { DISHDOWN_DATA_DIR: EXAMPLES_DATA_DIR, DISHDOWN_LOCALE: 'pt-PT' },
		watch: false,
		log: capturingLogger(),
		database: ':memory:'
	});
	ctx = { grocery: app.grocery, plan: app.plan, index: app.index, locale: 'pt-PT', origin: 'https://food.example', userId: 'Assistant', canWrite: true, today: '2026-11-29' };
});

afterEach(() => app.close());

let nextId = 1;
function rpc(method: string, params?: unknown) {
	const answer = handleMcp(JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }), ctx);
	return answer.body as { result?: any; error?: { code: number; message: string } };
}

describe('handleMcp', () => {
	it('initializes with the asked version, or the newest it knows', () => {
		expect(rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {} }).result).toMatchObject({
			protocolVersion: '2025-03-26',
			capabilities: { tools: { listChanged: false } },
			serverInfo: { name: 'dishdown' }
		});
		expect(rpc('initialize', { protocolVersion: '2099-01-01' }).result.protocolVersion).toBe('2025-06-18');
	});

	it('reports the app version from package.json (#126)', () => {
		const pkg = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')) as { version: string };
		expect(rpc('initialize', {}).result.serverInfo.version).toBe(pkg.version);
	});

	it('answers 202 with no body to a notification', () => {
		expect(handleMcp(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }), ctx)).toEqual({ status: 202, body: null });
	});

	it('refuses broken messages with JSON-RPC errors', () => {
		expect(handleMcp('{', ctx)).toMatchObject({ status: 400, body: { error: { code: -32700 } } });
		expect(handleMcp('[]', ctx)).toMatchObject({ status: 400, body: { error: { code: -32600 } } });
		expect(handleMcp('{"id":1,"method":"ping"}', ctx)).toMatchObject({ status: 400, body: { error: { code: -32600 } } });
		expect(rpc('resources/list').error!.code).toBe(-32601);
		expect(rpc('tools/call', { name: 'nope' }).error!.code).toBe(-32602);
		expect(rpc('ping').result).toEqual({});
	});

	it('lists the six tools with object schemas', () => {
		const tools = rpc('tools/list').result.tools as { name: string; inputSchema: { type: string } }[];
		expect(tools.map((t) => t.name)).toEqual(['get_shopping_list', 'add_shopping_item', 'check_shopping_item', 'get_meal_plan', 'search_recipes', 'get_recipe']);
		for (const t of tools) expect(t.inputSchema.type).toBe('object');
		expect(MCP_TOOLS).toHaveLength(6);
	});

	it('leaves out the list tools while the list is off (#124)', () => {
		ctx.features = { ...allFeaturesOn(), list: false };
		const tools = rpc('tools/list').result.tools as { name: string }[];
		expect(tools.map((t) => t.name)).toEqual(['get_meal_plan', 'search_recipes', 'get_recipe']);
		const unknown = rpc('tools/call', { name: 'nope' }).error!;
		const off = rpc('tools/call', { name: 'get_shopping_list' }).error!;
		expect(off.code).toBe(unknown.code);
		expect(rpc('tools/call', { name: 'add_shopping_item', arguments: { text: 'milk' } }).error!.code).toBe(-32602);
		expect(app.grocery.list().items).toHaveLength(0);
	});

	it('leaves out the meal plan tool while the plan is off (#124)', () => {
		ctx.features = { ...allFeaturesOn(), plan: false };
		const tools = rpc('tools/list').result.tools as { name: string }[];
		expect(tools.map((t) => t.name)).toEqual(['get_shopping_list', 'add_shopping_item', 'check_shopping_item', 'search_recipes', 'get_recipe']);
		expect(rpc('tools/call', { name: 'get_meal_plan' }).error!.code).toBe(-32602);
	});

	it('gives a read token only the read tools, and refuses a write tool (#125)', () => {
		ctx.canWrite = false;
		const tools = rpc('tools/list').result.tools as { name: string }[];
		expect(tools.map((t) => t.name)).toEqual(['get_shopping_list', 'get_meal_plan', 'search_recipes', 'get_recipe']);
		const r = rpc('tools/call', { name: 'add_shopping_item', arguments: { text: 'milk' } }).result;
		expect(r.isError).toBe(true);
		expect(r.content[0].text).toMatch(/only read/);
		expect(app.grocery.list().items).toHaveLength(0);
		expect(rpc('tools/call', { name: 'get_shopping_list' }).result.isError).toBeUndefined();
	});

	it('adds and checks off an item through the same store, with the token name', () => {
		const added = rpc('tools/call', { name: 'add_shopping_item', arguments: { text: '2 kg batatas' } }).result;
		expect(added.isError).toBeUndefined();
		const key = added.structuredContent.items[0].key as string;
		expect(JSON.parse(added.content[0].text)).toEqual(added.structuredContent);

		const checked = rpc('tools/call', { name: 'check_shopping_item', arguments: { key, checked: true } }).result;
		expect(checked.structuredContent.items[0]).toMatchObject({ text: '2 kg batatas', checked: true, checkedBy: 'Assistant' });
		expect(app.grocery.list().items[0]!.checkedBy).toBe('Assistant');
	});

	it('answers a refused call as a tool error, not a protocol error', () => {
		const r = rpc('tools/call', { name: 'check_shopping_item', arguments: { key: 'nada', checked: true } }).result;
		expect(r.isError).toBe(true);
		expect(r.content[0].text).toContain('No item');
		expect(rpc('tools/call', { name: 'get_meal_plan', arguments: { from: 'ontem' } }).result.isError).toBe(true);
	});

	it('marks the recipe tools as read-only and keeps them with every feature off, for a read token', () => {
		ctx.canWrite = false;
		ctx.features = { ...allFeaturesOn(), list: false, plan: false };
		const tools = rpc('tools/list').result.tools as { name: string; annotations: { readOnlyHint: boolean; idempotentHint: boolean } }[];
		expect(tools.map((t) => t.name)).toEqual(['search_recipes', 'get_recipe']);
		for (const t of tools) expect(t.annotations).toMatchObject({ readOnlyHint: true, idempotentHint: true });
		expect(rpc('tools/call', { name: 'get_recipe', arguments: { slug: 'sopa-de-legumes' } }).result.isError).toBeUndefined();
	});

	it('searches recipes and reads one', () => {
		const found = rpc('tools/call', { name: 'search_recipes', arguments: { query: 'sopa', tags: ['vegan'], ingredients: ['cenoura'], limit: 5 } }).result;
		expect(found.isError).toBeUndefined();
		expect(found.structuredContent).toMatchObject({
			locale: 'pt-PT',
			total: 1,
			recipes: [{ title: 'Sopa de legumes', slug: 'sopa-de-legumes', url: 'https://food.example/recipes/sopa-de-legumes' }]
		});
		expect(JSON.parse(found.content[0].text)).toEqual(found.structuredContent);
		expect(rpc('tools/call', { name: 'search_recipes', arguments: {} }).result.structuredContent.total).toBe(5);

		const one = rpc('tools/call', { name: 'get_recipe', arguments: { slug: 'sopa-de-legumes' } }).result;
		expect(one.structuredContent).toMatchObject({ title: 'Sopa de legumes', servings: 6 });
		expect(one.structuredContent.ingredientGroups[0].items).toHaveLength(7);
	});

	it('answers a bad recipe call as a tool error', () => {
		const missing = rpc('tools/call', { name: 'get_recipe', arguments: { slug: 'nada' } }).result;
		expect(missing.isError).toBe(true);
		expect(missing.content[0].text).toBe('No recipe has this slug.');
		expect(rpc('tools/call', { name: 'get_recipe', arguments: {} }).result.isError).toBe(true);
		expect(rpc('tools/call', { name: 'search_recipes', arguments: { limit: 0 } }).result.isError).toBe(true);
		expect(rpc('tools/call', { name: 'search_recipes', arguments: { tags: 'Food' } }).result.isError).toBe(true);
	});

	it('reads the plan from today by default', () => {
		const r = rpc('tools/call', { name: 'get_meal_plan', arguments: {} }).result;
		expect(r.structuredContent).toMatchObject({ from: '2026-11-29', to: '2026-12-05', meals: [] });
	});
});
