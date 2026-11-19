/**
 * Share links (DESIGN.md §11 step 6e, **Decided**), shared by the server and
 * the client. Types and one pure validator; safe to import from client code.
 *
 * A share link is `/s/<token>`: a public, read-only page of one recipe. The
 * token is 128 random bits as base64url (22 characters).
 */

/** How long a new link works. */
export const SHARE_EXPIRIES = ['1d', '7d', '30d', 'never'] as const;
export type ShareExpiry = (typeof SHARE_EXPIRIES)[number];
export const DEFAULT_SHARE_EXPIRY: ShareExpiry = '7d';

export const SHARE_EXPIRY_DAYS: Readonly<Record<ShareExpiry, number | null>> = { '1d': 1, '7d': 7, '30d': 30, never: null };
export const SHARE_EXPIRY_LABELS: Readonly<Record<ShareExpiry, string>> = {
	'1d': '1 day',
	'7d': '7 days',
	'30d': '30 days',
	never: 'Never'
};

/** At most this many active links per recipe. */
export const MAX_SHARES_PER_RECIPE = 20;

export const SHARE_TOKEN = /^[A-Za-z0-9_-]{22}$/;

export function sharePath(token: string): string {
	return `/s/${token}`;
}

/**
 * The public routes of a share link (DESIGN.md §7: "share links bypass auth
 * by design"): the page `/s/<token>`, its data and its images. The auth modes
 * of §11 step 7 let exactly these paths through without a user. The layout
 * and the service worker use it too: a shared page has no way into the app.
 */
export function isSharePath(pathname: string): boolean {
	return pathname.startsWith('/s/');
}

export interface ShareLinkView {
	token: string;
	/** The recipe's title when the link was made, or after its last rename. */
	recipeTitle: string;
	/** The recipe's slug now, or null when the note is no longer in the recipes folder. */
	recipeSlug: string | null;
	/** ISO timestamps. `expiresAt` is null for a link that never expires. */
	createdAt: string;
	expiresAt: string | null;
	createdBy: string | null;
}

/** The active links: of one recipe (the recipe page), or all (`/settings`). */
export interface SharesData {
	links: ShareLinkView[];
}

export type ShareOp = { op: 'create'; slug: string; expiry: ShareExpiry } | { op: 'revoke'; token: string };

/** A ShareOp from untrusted JSON, or an error message. */
export function parseShareOp(input: unknown): ShareOp | string {
	if (typeof input !== 'object' || input === null) return 'The body must be a JSON object.';
	const o = input as Record<string, unknown>;
	switch (o.op) {
		case 'create':
			if (typeof o.slug !== 'string' || o.slug === '' || o.slug.length > 500) return '"slug" must be a recipe slug.';
			if (!SHARE_EXPIRIES.includes(o.expiry as ShareExpiry)) return `"expiry" must be one of ${SHARE_EXPIRIES.join(', ')}.`;
			return { op: 'create', slug: o.slug, expiry: o.expiry as ShareExpiry };
		case 'revoke':
			if (typeof o.token !== 'string' || !SHARE_TOKEN.test(o.token)) return '"token" must be a share token.';
			return { op: 'revoke', token: o.token };
		default:
			return '"op" must be "create" or "revoke".';
	}
}
