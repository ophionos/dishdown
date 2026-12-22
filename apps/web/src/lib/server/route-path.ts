/**
 * The request path as SvelteKit matches it against the routes. Kit decodes the
 * path before it picks a route, so `/%61pi/tokens` runs the route `/api/tokens`.
 * `handle` decides on this path, never on the raw `event.url.pathname`:
 * otherwise an encoded letter passes a check and still reaches the route.
 *
 * The same rule as Kit's `decode_pathname`: `decodeURI`, with `%25` kept. So an
 * encoded `/`, `?` or `#` stays encoded, and nothing is decoded twice. Kit runs
 * no route for a malformed path; it is returned as it is.
 */
export function routePath(pathname: string): string {
	try {
		return pathname.split('%25').map(decodeURI).join('%25');
	} catch {
		return pathname;
	}
}
