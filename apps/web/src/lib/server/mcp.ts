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
import { ApiError, apiAddItem, apiCheckItem, apiList, apiPlan, MAX_PLAN_DAYS } from './api-v1.ts';
import { allFeaturesOn, type Feature, type FeatureFlags } from '#lib/feature-types.ts';
import type { GroceryStore } from './grocery-store.ts';
import type { PlanStore } from './plan-store.ts';

/** The protocol versions this handler speaks, newest first. */
export const MCP_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26'] as const;
const LATEST = MCP_PROTOCOL_VERSIONS[0];

export interface McpContext {
	grocery: GroceryStore;
	plan: PlanStore;
	/** The public origin, for recipe links. */
	origin: string;
	/** The API token's name: the user id of a change. */
	userId: string | null;
	today?: string;
	/** The effective feature flags (#124); a tool of a feature that is off is not listed and not callable. Default: all on. */
	features?: FeatureFlags;
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonRpcId = string | number;

interface Tool {
	name: string;
	/** The household feature that the tool belongs to (#124). */
	feature: Feature;
	title: string;
	description: string;
	inputSchema: { type: 'object'; properties: Record<string, unknown>; required?: string[]; additionalProperties: false };
	annotations: { readOnlyHint: boolean; destructiveHint: false; idempotentHint: boolean; openWorldHint: false };
	run: (args: Record<string, unknown>, ctx: McpContext) => unknown;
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
	return MCP_TOOLS.filter((t) => flags[t.feature]);
}

function toolList(ctx: McpContext): Json {
	return activeTools(ctx).map((t) => ({
		name: t.name,
		title: t.title,
		description: t.description,
		inputSchema: t.inputSchema as unknown as Json,
		annotations: t.annotations
	}));
}

function callTool(params: Record<string, unknown>, ctx: McpContext): { error: string } | { result: Json } {
	const tool = activeTools(ctx).find((t) => t.name === params.name);
	if (!tool) return { error: `Unknown tool: ${JSON.stringify(params.name)}.` };
	const args = params.arguments ?? {};
	if (typeof args !== 'object' || args === null || Array.isArray(args)) return { error: '"arguments" must be an object.' };
	try {
		const value = JSON.parse(JSON.stringify(tool.run(args as Record<string, unknown>, ctx))) as Json;
		return { result: { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value } };
	} catch (e) {
		if (e instanceof ApiError) return { result: { content: [{ type: 'text', text: e.message }], isError: true } };
		throw e;
	}
}

/** Answers one POST body (the raw text). */
export function handleMcp(text: string, ctx: McpContext): McpAnswer {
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
					'Dishdown is a household recipe app. These tools read and change its shopping list and read its meal plan. Write list items in the household language (see "locale" in the answers).'
			});
		}
		case 'ping':
			return rpcResult(id, {});
		case 'tools/list':
			return rpcResult(id, { tools: toolList(ctx) });
		case 'tools/call': {
			const r = callTool(params, ctx);
			return 'error' in r ? rpcError(id, INVALID_PARAMS, r.error) : rpcResult(id, r.result);
		}
		default:
			return rpcError(id, METHOD_NOT_FOUND, `Unknown method: ${m.method}.`);
	}
}
