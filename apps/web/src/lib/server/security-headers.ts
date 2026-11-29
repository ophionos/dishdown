/**
 * Headers that `handle` adds to every answer (#81).
 *
 * - A page of another site may not show this app in a frame (clickjacking: a
 *   framed page is signed in through a kept basic login, or needs none). Same-origin
 *   frames stay allowed: viewport checks inject same-origin iframes.
 * - The browser never guesses a content type.
 *
 * A route's own Content-Security-Policy (the SVG sandbox of `images.ts`) is kept;
 * X-Frame-Options still covers framing then.
 */
const HEADERS: Readonly<Record<string, string>> = {
	'x-frame-options': 'SAMEORIGIN',
	'content-security-policy': "frame-ancestors 'self'",
	'x-content-type-options': 'nosniff'
};

/** Sets each header the response does not have yet, and answers the response. */
export function withSecurityHeaders(response: Response): Response {
	for (const [name, value] of Object.entries(HEADERS)) {
		if (!response.headers.has(name)) response.headers.set(name, value);
	}
	return response;
}
