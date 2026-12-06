/**
 * The read-only role (#139), enforced on the server: a read-only request sees
 * the recipes, the plan and the list, and checks off list items. Every other
 * change is refused here, in `handle`, before any route runs; the UI only
 * hides the controls.
 *
 * Two routes take a POST that a read-only request may send for some ops: the
 * list (`check` only) and nutrition (`estimate` only). `handle` lets those
 * through and the route checks the op (`readOnlyOpAllowed`).
 *
 * Share links and access tokens are refused also for reading: a token or a
 * share address gives more rights than the role (a share opens a recipe to
 * anyone, a feed address the plan to anyone).
 */
import { isReadMethod } from '#lib/access-token-types.ts';
import { isSharePath } from '#lib/share-types.ts';
import type { Role } from './auth.ts';

export const READ_ONLY_USER_MESSAGE = 'You are signed in as read-only. Only check-offs on the list are saved.';

/** Routes whose POST runs some ops for a read-only request; the route checks the op. */
const OP_ROUTES: ReadonlySet<string> = new Set(['/api/list', '/api/nutrition']);

/** Routes a read-only request may not use at all, also for reading. */
const SECRET_ROUTES: ReadonlySet<string> = new Set(['/api/shares', '/api/tokens']);

/**
 * What `handle` does with a request of this role: `refuse` answers 403
 * (`readOnlyUser`), `pass` lets the route run. A full role always passes.
 * A share path passes: the share routes check their own token (#140).
 */
export function readOnlyGate(pathname: string, method: string, role: Role): 'pass' | 'refuse' {
	if (role === 'full' || isSharePath(pathname)) return 'pass';
	const path = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
	if (SECRET_ROUTES.has(path)) return 'refuse';
	if (isReadMethod(method)) return 'pass';
	return OP_ROUTES.has(path) ? 'pass' : 'refuse';
}

/** The ops of an `OP_ROUTES` route that a read-only request may run. */
const READ_ONLY_OPS: Readonly<Record<string, ReadonlySet<string>>> = {
	'/api/list': new Set(['check']),
	'/api/nutrition': new Set(['estimate'])
};

/** True when a request of this role may run this op on this route. */
export function readOnlyOpAllowed(route: '/api/list' | '/api/nutrition', op: string, role: Role): boolean {
	return role === 'full' || READ_ONLY_OPS[route]!.has(op);
}

/** The 403 of a refused read-only request: JSON with the code, as `error()` answers. */
export function readOnlyAnswer(): Response {
	return new Response(JSON.stringify({ message: READ_ONLY_USER_MESSAGE, code: 'readOnlyUser' }), {
		status: 403,
		headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
	});
}
