import { getApp } from '#lib/server/app-state.ts';
import { handleMcp, MCP_PROTOCOL_VERSIONS } from '#lib/server/mcp.ts';
import type { RequestHandler } from './$types';

const HEADERS = { 'content-type': 'application/json', 'cache-control': 'no-store' };

function plain(status: number, message: string, headers: Record<string, string> = {}): Response {
	return new Response(JSON.stringify({ message }), { status, headers: { ...HEADERS, ...headers } });
}

/**
 * MCP over Streamable HTTP (#40), stateless, JSON answers only. `handle` lets a
 * request reach this route only with a valid `api` token; the route checks it
 * again. See `lib/server/mcp.ts` and docs/api.md.
 */
export const POST: RequestHandler = async ({ request, locals, url }) => {
	if (!locals.apiToken) return plain(401, 'This needs an API token: "Authorization: Bearer <token>".');
	// The transport asks servers to check Origin (DNS rebinding). A program sends none;
	// a browser page from another site is refused.
	const origin = request.headers.get('origin');
	if (origin !== null && origin !== url.origin) return plain(403, 'This origin may not call the MCP endpoint.');
	const version = request.headers.get('mcp-protocol-version');
	if (version !== null && !(MCP_PROTOCOL_VERSIONS as readonly string[]).includes(version)) {
		return plain(400, `Unsupported MCP-Protocol-Version: ${version}. Supported: ${MCP_PROTOCOL_VERSIONS.join(', ')}.`);
	}
	const { grocery, plan, pantry, index, config, features } = await getApp();
	const answer = await handleMcp(await request.text(), {
		grocery,
		plan,
		pantry,
		index,
		locale: config.locale,
		features: features.effective(),
		origin: url.origin,
		userId: locals.userId,
		canWrite: locals.apiToken.canWrite
	});
	if (answer.body === null) return new Response(null, { status: 202 });
	return new Response(JSON.stringify(answer.body), { status: answer.status, headers: HEADERS });
};

/** No server-sent event stream: this server never sends a message on its own. */
export const GET: RequestHandler = () => plain(405, 'Use POST.', { allow: 'POST' });

/** No sessions, so nothing to end. */
export const DELETE: RequestHandler = () => plain(405, 'This server has no sessions.', { allow: 'POST' });
