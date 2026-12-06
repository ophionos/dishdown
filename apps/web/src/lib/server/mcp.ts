/**
 * The MCP endpoint (#40): a hand-written, stateless JSON-RPC handler for the
 * Streamable HTTP transport, with tools only.
 *
 * Why not the SDK: `@modelcontextprotocol/server` 2.4.0 with zod added about
 * 25 MB of resident memory in a measurement (54.8 → 79.5 MB, three runs), a
 * quarter of the 100 MiB idle target. This handler needs no dependency.
 *
 * - One POST carries one JSON-RPC message. A request gets one JSON answer
 *   (`application/json`, never an SSE stream). A notification or a response
 *   gets 202 with no body.
 * - No sessions (no `Mcp-Session-Id`): every call stands alone, and the token
 *   in `Authorization: Bearer` is checked by `handle` on every request.
 * - The tools call the same functions as the REST routes (`api-v1.ts`), not
 *   the REST API over HTTP. A tool error is a result with `isError: true`.
 */
import {
	ApiError,
	apiAddItem,
	apiAddMeal,
	apiAddPantryItem,
	apiAddPlanToList,
	apiAddRecipeToList,
	apiCheckItem,
	apiList,
	apiMoveMeal,
	apiPantry,
	apiPlan,
	apiRecipe,
	apiRecipes,
	apiRemoveMeal,
	apiRemovePantryItem,
	MAX_PLAN_DAYS,
	MAX_RECIPE_LIMIT
} from './api-v1.ts';
import { MAX_LABEL } from '#lib/plan-types.ts';
import { allFeaturesOn, type Feature, type FeatureFlags } from '#lib/feature-types.ts';
import { READ_ONLY_TOKEN_MESSAGE } from '#lib/access-token-types.ts';
import type { GroceryStore } from './grocery-store.ts';
import type { PantryStore } from './pantry-store.ts';
import type { PlanStore } from './plan-store.ts';
import type { RecipeIndex } from './recipe-index.ts';

/** The protocol versions this handler speaks, newest first. */
export const MCP_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26'] as const;
const LATEST = MCP_PROTOCOL_VERSIONS[0];

export interface McpContext {
	grocery: GroceryStore;
	plan: PlanStore;
	/** pantry.md (#125). */
	pantry: PantryStore;
	/** The recipes (#125). */
	index: RecipeIndex;
	/** The household's recipe locale, as the answers carry it. */
	locale: string;
	/** The public origin, for recipe links. */
	origin: string;
	/** The API token's name: the user id of a change. */
	userId: string | null;
	/** The token may change data (#125). A read token sees only the read tools; a call of a write tool is refused. */
	canWrite: boolean;
	today?: string;
	/** The effective feature flags (#124); a tool of a feature that is off is not listed and not callable. Default: all on. */
	features?: FeatureFlags;
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonRpcId = string | number;

interface Tool {
	name: string;
	/** The household feature that the tool belongs to (#124); null for a tool that is always on (recipes). */
	feature: Feature | null;
	/** A second feature that the tool needs (a planned range on the list needs the Meal plan too). */
	alsoNeeds?: Feature;
	title: string;
	description: string;
	inputSchema: { type: 'object'; properties: Record<string, unknown>; required?: string[]; additionalProperties: false };
	annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: false };
	run: (args: Record<string, unknown>, ctx: McpContext) => unknown | Promise<unknown>;
}

const DATE = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' };

export const MCP_TOOLS: readonly Tool[] = [
	{
		name: 'get_shopping_list',
		feature: 'list',
		title: 'Read the shopping list',
		description:
			'The household shopping list: each item with its key, name, amount, a one-line text, its aisle, its shop, whether it is checked off, and the recipes that need it. "shops" lists the household\'s shops; pass "shop" to read only the items to buy at one shop.',
		inputSchema: {
			type: 'object',
			properties: { shop: { type: 'string', minLength: 1, description: 'Only the items to buy at this shop (one of "shops" in the answer).' } },
			additionalProperties: false
		},
		annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		run: (args, ctx) => apiList(ctx.grocery, args.shop === undefined ? {} : { shop: args.shop })
	},
	{
		name: 'add_shopping_item',
		feature: 'list',
		title: 'Add an item to the shopping list',
		description:
			'Adds one item, written as a person would type it, in the household language: "2 kg batatas", "milk", "3 eggs". Answers the list after the change.',
		inputSchema: {
			type: 'object',
			properties: {
				text: { type: 'string', minLength: 1, maxLength: 200, description: 'The item, with an optional amount first.' },
				shop: { type: 'string', minLength: 1, description: 'Optional: the shop to buy it at (one of "shops" from get_shopping_list). Without it, the shop of its aisle.' }
			},
			required: ['text'],
			additionalProperties: false
		},
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
		run: (args, ctx) => apiAddItem(ctx.grocery, { text: args.text, shop: args.shop }, ctx.userId)
	},
	{
		name: 'check_shopping_item',
		feature: 'list',
		title: 'Check off or uncheck a shopping list item',
		description: 'Sets whether an item is checked off. Take the key from get_shopping_list. Answers the list after the change.',
		inputSchema: {
			type: 'object',
			properties: {
				key: { type: 'string', description: 'The item key from get_shopping_list.' },
				checked: { type: 'boolean', description: 'true to check off, false to uncheck.' }
			},
			required: ['key', 'checked'],
			additionalProperties: false
		},
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		run: (args, ctx) => apiCheckItem(ctx.grocery, { key: args.key, checked: args.checked }, ctx.userId)
	},
	{
		name: 'add_recipe_to_list',
		feature: 'list',
		title: 'Add a recipe to the shopping list',
		description:
			'Puts a recipe\'s ingredients on the shopping list, as "Add to list" does. "recipe" is the slug from search_recipes. "scale" multiplies the amounts (default 1). Salt, pepper, water and "q.b." lines are left out unless "includeStaples" is true. It replaces the recipe\'s earlier rows, so a second call at another scale changes the amounts and does not add them twice. Answers the list after the change.',
		inputSchema: {
			type: 'object',
			properties: {
				recipe: { type: 'string', minLength: 1, description: 'The recipe slug from search_recipes.' },
				scale: { type: 'number', description: 'How much of the recipe to make, as a factor (default 1).' },
				includeStaples: { type: 'boolean', description: 'true to add salt, pepper, water and "q.b." lines too (default false).' }
			},
			required: ['recipe'],
			additionalProperties: false
		},
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		run: (args, ctx) =>
			apiAddRecipeToList(ctx.grocery, ctx.index, { recipe: args.recipe, scale: args.scale, includeStaples: args.includeStaples }, ctx.userId, ctx.locale)
	},
	{
		name: 'add_planned_meals_to_list',
		feature: 'list',
		alsoNeeds: 'plan',
		title: 'Add planned meals to the shopping list',
		description: `Puts the ingredients of every planned recipe meal from "from" to "to" (YYYY-MM-DD, both included, at most ${MAX_PLAN_DAYS} days) on the shopping list, as "Add days to list" does. Answers the list after the change, and "skipped": the meals left out because their recipe note is missing.`,
		inputSchema: {
			type: 'object',
			properties: { from: { ...DATE, description: 'First day.' }, to: { ...DATE, description: 'Last day.' } },
			required: ['from', 'to'],
			additionalProperties: false
		},
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		run: (args, ctx) => apiAddPlanToList(ctx.plan, ctx.grocery, { from: args.from, to: args.to }, ctx.userId)
	},
	{
		name: 'get_meal_plan',
		feature: 'plan',
		title: 'Read the meal plan',
		description: `The planned meals from "from" to "to" (YYYY-MM-DD, both included, at most ${MAX_PLAN_DAYS} days). Without them: today and the next 6 days. Each meal has its date, meal type, title, recipe link, time window, and whether it is leftovers or the household is away.`,
		inputSchema: {
			type: 'object',
			properties: { from: { ...DATE, description: 'First day.' }, to: { ...DATE, description: 'Last day.' } },
			additionalProperties: false
		},
		annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		run: (args, ctx) =>
			apiPlan(
				ctx.plan,
				{ from: typeof args.from === 'string' ? args.from : null, to: typeof args.to === 'string' ? args.to : null },
				ctx.origin,
				ctx.today
			)
	},
	{
		name: 'add_meal',
		feature: 'plan',
		title: 'Add a meal to the meal plan',
		description:
			'Plans one meal on a date: either a recipe ("recipe", the slug from search_recipes) or a custom meal ("label", for example "Pizza fora"), not both. "mealType" is a meal type name from the "mealTypes" of get_meal_plan (case and accents ignored); without it the meal has no meal type. "scale" multiplies the recipe (default 1). "redomPortions" adds extra portions for leftovers (a recipe only). Answers the new meal as get_meal_plan shows it.',
		inputSchema: {
			type: 'object',
			properties: {
				date: { ...DATE, description: 'The day of the meal.' },
				mealType: { type: 'string', minLength: 1, description: 'A meal type name from "mealTypes" of get_meal_plan. Optional.' },
				recipe: { type: 'string', minLength: 1, description: 'The recipe slug from search_recipes. Give this or "label".' },
				label: { type: 'string', minLength: 1, maxLength: MAX_LABEL, description: 'A custom meal without a recipe. Give this or "recipe".' },
				scale: { type: 'number', description: 'How much of the recipe to make, as a factor (default 1).' },
				redomPortions: { type: 'number', exclusiveMinimum: 0, maximum: 100, description: 'Extra portions for leftovers (a recipe meal only).' },
				requestId: { type: 'string', minLength: 16, maxLength: 64, description: 'Optional: a retry with the same id adds the meal once.' }
			},
			required: ['date'],
			additionalProperties: false
		},
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
		run: (args, ctx) => apiAddMeal(ctx.plan, args, ctx.userId, ctx.origin)
	},
	{
		name: 'move_meal',
		feature: 'plan',
		title: 'Move a planned meal',
		description:
			'Moves a meal to a date and meal type. Take "id" from get_meal_plan and the meal type name from its "mealTypes"; without "mealType" the meal has no meal type. A meal with leftovers takes them along. Answers the meal after the move.',
		inputSchema: {
			type: 'object',
			properties: {
				id: { type: 'integer', minimum: 1, description: 'The meal id from get_meal_plan.' },
				date: { ...DATE, description: 'The new day.' },
				mealType: { type: 'string', minLength: 1, description: 'A meal type name from "mealTypes" of get_meal_plan. Optional.' }
			},
			required: ['id', 'date'],
			additionalProperties: false
		},
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		run: (args, ctx) => apiMoveMeal(ctx.plan, args, ctx.userId, ctx.origin)
	},
	{
		name: 'remove_meal',
		feature: 'plan',
		title: 'Remove a meal from the meal plan',
		description:
			'Removes a planned meal. Take "id" from get_meal_plan. Its leftovers and its items on the shopping list are removed too. This cannot be undone.',
		inputSchema: {
			type: 'object',
			properties: { id: { type: 'integer', minimum: 1, description: 'The meal id from get_meal_plan.' } },
			required: ['id'],
			additionalProperties: false
		},
		annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
		run: (args, ctx) => apiRemoveMeal(ctx.plan, args, ctx.userId)
	},
	{
		name: 'get_pantry',
		feature: 'pantry',
		title: 'Read the pantry',
		description:
			'What the household has at home (pantry.md): its groups, each with a heading (null for the lines before any heading) and its lines. A line has "line" (its line number), "text" (as written, for example "- *500 g* arroz"), "amount" ("500 g", or null: a line without an amount only says the household has the item) and "name". Use "line" and "text" with remove_pantry_item.',
		inputSchema: { type: 'object', properties: {}, additionalProperties: false },
		annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		run: (_args, ctx) => apiPantry(ctx.pantry, ctx.locale)
	},
	{
		name: 'add_pantry_item',
		feature: 'pantry',
		title: 'Add a line to the pantry',
		description:
			'Adds one line to the pantry, in the household language. Write an amount between asterisks before the name: "*500 g* arroz"; a line without an amount ("Azeite") only says the household has it. "group" is a heading title from get_pantry (case and accents ignored); without it the line goes to the lines without a group. It does not check for a duplicate. Answers the pantry after the change.',
		inputSchema: {
			type: 'object',
			properties: {
				text: { type: 'string', minLength: 1, maxLength: 200, description: 'The line, on one line: "*500 g* arroz" or "Azeite".' },
				group: { type: 'string', minLength: 1, description: 'A group heading from get_pantry. Optional.' }
			},
			required: ['text'],
			additionalProperties: false
		},
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
		run: (args, ctx) => apiAddPantryItem(ctx.pantry, ctx.grocery, { text: args.text, group: args.group }, ctx.locale)
	},
	{
		name: 'remove_pantry_item',
		feature: 'pantry',
		title: 'Remove a line from the pantry',
		description:
			'Removes one line from the pantry. Take "line" and "text" from get_pantry. If the line at that number is not that text any more, nothing is removed and the call is refused: read the pantry again. This cannot be undone. Answers the pantry after the change.',
		inputSchema: {
			type: 'object',
			properties: {
				line: { type: 'integer', minimum: 0, description: 'The "line" of the item from get_pantry.' },
				text: { type: 'string', minLength: 1, description: 'The "text" of the item from get_pantry.' }
			},
			required: ['line', 'text'],
			additionalProperties: false
		},
		annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
		run: (args, ctx) => apiRemovePantryItem(ctx.pantry, ctx.grocery, { line: args.line, text: args.text }, ctx.locale)
	},
	{
		name: 'search_recipes',
		feature: null,
		title: 'Search the recipes',
		description: `Searches the household's recipes. "query" is free text: every word must match the title, a tag, the folder or an ingredient; "ing:cenoura" or ing:"grão de bico" matches ingredient names only. "tags" keeps recipes that have every one of these whole tags; "ingredients" keeps recipes that have each of these ingredients. Title matches come first. Answers "total" (all matches) and up to "limit" recipes (default 20, at most ${MAX_RECIPE_LIMIT}), each with its title, slug, link, tags, servings, total time in minutes and ingredient names. Use the "slug" with get_recipe to read a whole recipe.`,
		inputSchema: {
			type: 'object',
			properties: {
				query: { type: 'string', description: 'Search text. Optional.' },
				tags: { type: 'array', items: { type: 'string' }, description: 'Whole tags the recipe must have (case and accents ignored).' },
				ingredients: { type: 'array', items: { type: 'string' }, description: 'Ingredient names the recipe must have.' },
				limit: { type: 'integer', minimum: 1, maximum: MAX_RECIPE_LIMIT, description: 'How many recipes to return (default 20).' }
			},
			additionalProperties: false
		},
		annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		run: (args, ctx) =>
			apiRecipes(ctx.index, { q: args.query, tags: args.tags, ingredients: args.ingredients, limit: args.limit }, ctx.origin, ctx.locale)
	},
	{
		name: 'get_recipe',
		feature: null,
		title: 'Read a recipe',
		description:
			'One recipe: its title, link, tags, servings, times, ingredients (as written and parsed into quantity, unit and name), steps, and its Markdown intro, method and notes. Take the "slug" from search_recipes or from the recipe link of get_meal_plan.',
		inputSchema: {
			type: 'object',
			properties: { slug: { type: 'string', minLength: 1, description: 'The recipe slug from search_recipes.' } },
			required: ['slug'],
			additionalProperties: false
		},
		annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		run: (args, ctx) => apiRecipe(ctx.index, args.slug, ctx.origin, ctx.locale)
	}
];

/** The result of one POST: a JSON body, or null for 202 with no body. */
export interface McpAnswer {
	status: 200 | 202 | 400;
	body: Json | null;
}

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;

function rpcError(id: JsonRpcId | null, code: number, message: string): McpAnswer {
	return { status: id === null ? 400 : 200, body: { jsonrpc: '2.0', id, error: { code, message } } };
}

function rpcResult(id: JsonRpcId, result: Json): McpAnswer {
	return { status: 200, body: { jsonrpc: '2.0', id, result } };
}

/** The tools of the features that are on. */
function activeTools(ctx: McpContext): readonly Tool[] {
	const flags = ctx.features ?? allFeaturesOn();
	return MCP_TOOLS.filter((t) => (t.feature === null || flags[t.feature]) && (t.alsoNeeds === undefined || flags[t.alsoNeeds]));
}

function toolList(ctx: McpContext): Json {
	return activeTools(ctx)
		.filter((t) => ctx.canWrite || t.annotations.readOnlyHint)
		.map((t) => ({
			name: t.name,
			title: t.title,
			description: t.description,
			inputSchema: t.inputSchema as unknown as Json,
			annotations: t.annotations
		}));
}

async function callTool(params: Record<string, unknown>, ctx: McpContext): Promise<{ error: string } | { result: Json }> {
	const tool = activeTools(ctx).find((t) => t.name === params.name);
	if (!tool) return { error: `Unknown tool: ${JSON.stringify(params.name)}.` };
	const args = params.arguments ?? {};
	if (typeof args !== 'object' || args === null || Array.isArray(args)) return { error: '"arguments" must be an object.' };
	if (!ctx.canWrite && !tool.annotations.readOnlyHint) {
		return { result: { content: [{ type: 'text', text: READ_ONLY_TOKEN_MESSAGE }], isError: true } };
	}
	try {
		const value = JSON.parse(JSON.stringify(await tool.run(args as Record<string, unknown>, ctx))) as Json;
		return { result: { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value } };
	} catch (e) {
		if (e instanceof ApiError) return { result: { content: [{ type: 'text', text: e.message }], isError: true } };
		throw e;
	}
}

/** Answers one POST body (the raw text). */
export async function handleMcp(text: string, ctx: McpContext): Promise<McpAnswer> {
	let message: unknown;
	try {
		message = JSON.parse(text);
	} catch {
		return rpcError(null, PARSE_ERROR, 'The body must be JSON.');
	}
	if (Array.isArray(message)) return rpcError(null, INVALID_REQUEST, 'Send one JSON-RPC message per request; batches are not supported.');
	if (typeof message !== 'object' || message === null || (message as { jsonrpc?: unknown }).jsonrpc !== '2.0') {
		return rpcError(null, INVALID_REQUEST, 'The body must be a JSON-RPC 2.0 message.');
	}
	const m = message as { id?: unknown; method?: unknown; params?: unknown };
	// A notification (no id) or a response to us (no method): accepted, nothing to answer.
	if (m.id === undefined || typeof m.method !== 'string') return { status: 202, body: null };
	if (typeof m.id !== 'string' && typeof m.id !== 'number') return rpcError(null, INVALID_REQUEST, '"id" must be a string or a number.');
	const id = m.id;
	const params = typeof m.params === 'object' && m.params !== null && !Array.isArray(m.params) ? (m.params as Record<string, unknown>) : {};

	switch (m.method) {
		case 'initialize': {
			const asked = params.protocolVersion;
			const version = MCP_PROTOCOL_VERSIONS.find((v) => v === asked) ?? LATEST;
			return rpcResult(id, {
				protocolVersion: version,
				capabilities: { tools: { listChanged: false } },
				serverInfo: { name: 'dishdown', title: 'Dishdown', version: __DISHDOWN_VERSION__ },
				instructions:
					'Dishdown is a household recipe app. These tools read and change its shopping list, its meal plan and its pantry, and search and read its recipes. Write list and pantry items in the household language (see "locale" in the answers).'
			});
		}
		case 'ping':
			return rpcResult(id, {});
		case 'tools/list':
			return rpcResult(id, { tools: toolList(ctx) });
		case 'tools/call': {
			const r = await callTool(params, ctx);
			return 'error' in r ? rpcError(id, INVALID_PARAMS, r.error) : rpcResult(id, r.result);
		}
		default:
			return rpcError(id, METHOD_NOT_FOUND, `Unknown method: ${m.method}.`);
	}
}
