import { error, json } from '@sveltejs/kit';
import { BAD_REQUEST, errorProps } from '#lib/error-codes.ts';
import { getApp } from '#lib/server/app-state.ts';
import { AccessTokenError } from '#lib/server/access-token-store.ts';
import { parseTokenOp, type AccessTokensData, type TokenScope } from '#lib/access-token-types.ts';
import type { RequestHandler } from './$types';

const NO_STORE = { 'cache-control': 'no-store' };

/** The scopes this endpoint manages: calendar feed addresses (#34) and API tokens (#40). */
const SCOPES: readonly TokenScope[] = ['plan:feed', 'api'];

/** The calendar feed and API tokens (AccessTokensData). An `api` token's view has no token text. */
export const GET: RequestHandler = async () => {
	const { tokens } = await getApp();
	return json({ tokens: SCOPES.flatMap((s) => tokens.all(s)) } satisfies AccessTokensData, { headers: NO_STORE });
};

/** Applies one TokenOp (JSON body). Answers `{ created }`: the new token for "create", null for "revoke". */
export const POST: RequestHandler = async ({ request, locals }) => {
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		error(400, 'The body must be JSON.', BAD_REQUEST);
	}
	const op = parseTokenOp(body, SCOPES);
	if (typeof op === 'string') error(400, op, BAD_REQUEST);
	const { tokens } = await getApp();
	try {
		if (op.op === 'revoke' && !SCOPES.some((s) => tokens.all(s).some((t) => t.id === op.id))) {
			throw new AccessTokenError('tokenGone', 'This token does not exist any more.', 404);
		}
		return json({ created: tokens.apply(op, locals.userId) }, { status: op.op === 'create' ? 201 : 200, headers: NO_STORE });
	} catch (e) {
		if (e instanceof AccessTokenError) error(e.status, e.message, errorProps(e));
		throw e;
	}
};
