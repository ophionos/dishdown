/**
 * HTTP glue for the REST routes below `/api/v1/` (#40). `handle` lets a request
 * reach them only with a valid `api` token (`locals.apiToken`); each route checks
 * it again, as the feed route does. Errors are `{ "message": "..." }` in English.
 */
import type { RequestEvent } from '@sveltejs/kit';
import { isReadMethod, READ_ONLY_TOKEN_MESSAGE } from '#lib/access-token-types.ts';
import { ApiError } from './api-v1.ts';

const HEADERS = { 'content-type': 'application/json', 'cache-control': 'no-store' };

export function apiJson(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status, headers: HEADERS });
}

function apiFailure(status: number, message: string): Response {
	return apiJson({ message }, status);
}

/** Runs a route body: refuses a request without a token, reads a JSON body for a POST, and answers an ApiError as JSON. */
export async function apiRoute(
	event: RequestEvent,
	run: (ctx: { body: unknown; userId: string | null }) => unknown | Promise<unknown>,
	/** The success status, or a function of the answer (an add answers 201, or 200 when a replay added nothing). */
	status: number | ((answer: any) => number) = 200
): Promise<Response> {
	if (!event.locals.apiToken) return apiFailure(401, 'This needs an API token: "Authorization: Bearer <token>".');
	// `handle` refuses a read token's write first (#125); checked again here, as the token is.
	if (!event.locals.apiToken.canWrite && !isReadMethod(event.request.method)) {
		return apiJson({ message: READ_ONLY_TOKEN_MESSAGE, code: 'readOnlyToken' }, 403);
	}
	let body: unknown = undefined;
	if (event.request.method === 'POST') {
		try {
			body = await event.request.json();
		} catch {
			return apiFailure(400, 'The body must be JSON.');
		}
	}
	try {
		const answer = await run({ body, userId: event.locals.userId });
		return apiJson(answer, typeof status === 'function' ? status(answer) : status);
	} catch (e) {
		if (e instanceof ApiError) return e.code ? apiJson({ message: e.message, code: e.code }, e.status) : apiFailure(e.status, e.message);
		throw e;
	}
}
