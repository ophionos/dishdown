/**
 * Access tokens (#34, #40), shared by the server and the client. Types and one
 * pure validator; safe to import from client code.
 *
 * One table, `access_token`, with a scope per token:
 * - `plan:feed`: the token is in the address of the plan's iCal feed,
 *   `/feed/<token>.ics`. Stored plain (like a share link), so `/settings` can
 *   show the address again.
 * - `api`: sent as `Authorization: Bearer` (#40). Stored only as a SHA-256 and
 *   shown once.
 * A token opens only its own scope. Revoke deletes the row.
 */

export const TOKEN_SCOPES = ['plan:feed', 'api'] as const;
export type TokenScope = (typeof TOKEN_SCOPES)[number];

/** 128 random bits as base64url. */
export const ACCESS_TOKEN = /^[A-Za-z0-9_-]{22}$/;
export const MAX_TOKEN_NAME = 80;
/** At most this many tokens of one scope. */
export const MAX_TOKENS_PER_SCOPE = 50;

const FEED_PATH = /^\/feed\/([A-Za-z0-9_-]{22})\.ics$/;

export function feedPath(token: string): string {
	return `/feed/${token}.ics`;
}

/** The token of a feed address, or null for any other path. */
export function feedToken(pathname: string): string | null {
	return FEED_PATH.exec(pathname)?.[1] ?? null;
}

/** Paths below `/feed/`: the auth check answers them itself, with the token in the path. */
export function isFeedPath(pathname: string): boolean {
	return pathname.startsWith('/feed/');
}

/**
 * Paths that only an `api` token opens (#40): the REST API below `/api/v1/` and the MCP
 * endpoint. The session's auth (a password, a proxy header, or `none`) never opens them.
 */
export function isApiPath(pathname: string): boolean {
	return pathname === '/api/v1' || pathname.startsWith('/api/v1/') || pathname === '/mcp';
}

/** The English refusal of a write with a read-only `api` token (#125), on REST (403) and MCP (a tool error). */
export const READ_ONLY_TOKEN_MESSAGE = 'This API token can only read. Create a token with read and write access on /settings.';

/** A method that never changes data: a read-only `api` token (#125) may use only these on `/api/v1/`. */
export function isReadMethod(method: string): boolean {
	return method === 'GET' || method === 'HEAD' || method === 'OPTIONS';
}

const BEARER =/^Bearer +([A-Za-z0-9_-]{22}) *$/i;

/** The token of an `Authorization: Bearer <token>` value, or null. */
export function bearerToken(header: string | null): string | null {
	return header === null ? null : (BEARER.exec(header)?.[1] ?? null);
}

export interface AccessTokenView {
	id: number;
	name: string;
	scope: TokenScope;
	/** The token, for a `plan:feed` token only. Null for an `api` token: it is shown once, at creation. */
	token: string | null;
	/** An `api` token that may change data (#125). False for a read-only `api` token and for every `plan:feed` token. */
	canWrite: boolean;
	/** ISO timestamp. */
	createdAt: string;
	createdBy: string | null;
}

export interface AccessTokensData {
	tokens: AccessTokenView[];
}

/** The answer of a create: the view, plus the token itself, which an `api` token shows only here. */
export interface CreatedToken {
	view: AccessTokenView;
	token: string;
}

/**
 * `canWrite` applies to an `api` token only (#125): false makes a token that only reads.
 * Left out, an `api` token may write, as tokens did before #125.
 */
export type TokenOp = { op: 'create'; name: string; scope: TokenScope; canWrite?: boolean } | { op: 'revoke'; id: number };

/** A TokenOp from untrusted JSON, or an error message. `scopes` limits what a client may create. */
export function parseTokenOp(input: unknown, scopes: readonly TokenScope[] = TOKEN_SCOPES): TokenOp | string {
	if (typeof input !== 'object' || input === null || Array.isArray(input)) return 'The body must be a JSON object.';
	const o = input as Record<string, unknown>;
	if (o.op === 'create') {
		const name = typeof o.name === 'string' ? o.name.replace(/\s+/g, ' ').trim() : '';
		if (name === '' || name.length > MAX_TOKEN_NAME) return `"name" must be 1 to ${MAX_TOKEN_NAME} characters.`;
		if (!scopes.includes(o.scope as TokenScope)) return `"scope" must be one of: ${scopes.join(', ')}.`;
		if (o.canWrite !== undefined && typeof o.canWrite !== 'boolean') return '"canWrite" must be true or false.';
		if (o.scope !== 'api') return { op: 'create', name, scope: o.scope as TokenScope };
		return { op: 'create', name, scope: 'api', canWrite: o.canWrite !== false };
	}
	if (o.op === 'revoke') {
		if (typeof o.id !== 'number' || !Number.isSafeInteger(o.id) || o.id < 1) return '"id" must be a token id.';
		return { op: 'revoke', id: o.id };
	}
	return `Unknown "op": ${JSON.stringify(o.op)}.`;
}
