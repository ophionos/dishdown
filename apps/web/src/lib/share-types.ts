/**
 * Share links, shared by the server and
 * the client. Types and one pure validator; safe to import from client code.
 *
 * A share link is `/s/<token>`: a public page of one recipe, of the shopping
 * list (#140, with check-offs) or of this week's plan (#140, with the recipes
 * of its meals). The token is 128 random bits as base64url (22 characters).
 */
import type { Density, TimeWindow } from '@dishdown/core';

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
/** At most this many active list links, and as many plan links (#140). */
export const MAX_SHARES_PER_KIND = 20;

/** What a link shares (#140). */
export const SHARE_KINDS = ['recipe', 'list', 'plan'] as const;
export type ShareKind = (typeof SHARE_KINDS)[number];

/** The longest label of a link; a check-off made through a list link records it as the user. */
export const MAX_SHARE_LABEL = 60;
/** The user of a check-off made through a list link without a label. */
export const SHARE_DEFAULT_USER = 'share';

export const SHARE_TOKEN = /^[A-Za-z0-9_-]{22}$/;

export function sharePath(token: string): string {
	return `/s/${token}`;
}

/**
 * The public routes of a share link (they bypass auth
 * by design): the page `/s/<token>`, its data and its images. The auth
 * check lets exactly these paths through without a user. The layout
 * and the service worker use it too: a shared page has no way into the app.
 */
export function isSharePath(pathname: string): boolean {
	return pathname.startsWith('/s/');
}

export interface ShareLinkView {
	token: string;
	kind: ShareKind;
	/** A recipe link: the recipe's title when the link was made, or after its last rename. Null for a list or plan link. */
	recipeTitle: string | null;
	/** A recipe link: the recipe's slug now, or null when the note is no longer in the recipes folder (or for another kind). */
	recipeSlug: string | null;
	/** A list link: the one shop it shows, or null for all shops. */
	shop: string | null;
	/** The name the household gave the link, or null. */
	label: string | null;
	/** ISO timestamps. `expiresAt` is null for a link that never expires. */
	createdAt: string;
	expiresAt: string | null;
	createdBy: string | null;
}

/** The active links: of one recipe (the recipe page), or all (`/settings`). */
export interface SharesData {
	links: ShareLinkView[];
}

export type ShareOp =
	| { op: 'create'; kind: 'recipe'; slug: string; expiry: ShareExpiry; label: string | null }
	/** `shop`: one shop of the list (#138), or null for all shops. */
	| { op: 'create'; kind: 'list'; shop: string | null; expiry: ShareExpiry; label: string | null }
	| { op: 'create'; kind: 'plan'; expiry: ShareExpiry; label: string | null }
	| { op: 'revoke'; token: string };

/** A label from untrusted input: trimmed, one line, at most MAX_SHARE_LABEL characters; empty is null. False when invalid. */
function parseLabel(value: unknown): string | null | false {
	if (value === undefined || value === null) return null;
	if (typeof value !== 'string' || /[\r\n]/.test(value)) return false;
	const v = value.trim();
	if (v.length > MAX_SHARE_LABEL) return false;
	return v === '' ? null : v;
}

/** A ShareOp from untrusted JSON, or an error message. A create without `kind` is a recipe link, as before #140. */
export function parseShareOp(input: unknown): ShareOp | string {
	if (typeof input !== 'object' || input === null) return 'The body must be a JSON object.';
	const o = input as Record<string, unknown>;
	switch (o.op) {
		case 'create': {
			if (!SHARE_EXPIRIES.includes(o.expiry as ShareExpiry)) return `"expiry" must be one of ${SHARE_EXPIRIES.join(', ')}.`;
			const expiry = o.expiry as ShareExpiry;
			const label = parseLabel(o.label);
			if (label === false) return `"label" must be one line of at most ${MAX_SHARE_LABEL} characters.`;
			const kind = o.kind ?? 'recipe';
			switch (kind) {
				case 'recipe':
					if (typeof o.slug !== 'string' || o.slug === '' || o.slug.length > 500) return '"slug" must be a recipe slug.';
					return { op: 'create', kind: 'recipe', slug: o.slug, expiry, label };
				case 'list': {
					if (o.shop !== undefined && o.shop !== null && (typeof o.shop !== 'string' || o.shop.trim() === '' || o.shop.length > 200)) {
						return '"shop" must be null (all shops) or a shop name.';
					}
					const shop = typeof o.shop === 'string' ? o.shop.trim() : null;
					return { op: 'create', kind: 'list', shop, expiry, label };
				}
				case 'plan':
					return { op: 'create', kind: 'plan', expiry, label };
				default:
					return `"kind" must be one of ${SHARE_KINDS.join(', ')}.`;
			}
		}
		case 'revoke':
			if (typeof o.token !== 'string' || !SHARE_TOKEN.test(o.token)) return '"token" must be a share token.';
			return { op: 'revoke', token: o.token };
		default:
			return '"op" must be "create" or "revoke".';
	}
}

/** One item of a shared list (#140): what to buy, never who checked it or where it comes from. */
export interface SharedListItem {
	key: string;
	name: string;
	unit: string;
	/** The amount to buy: the pantry's rest for a partly covered item (#33), else the sum; null when none has one. */
	quantity: number | null;
	/** The aisle. */
	category: string;
	checked: boolean;
}

/**
 * `/s/<token>` of a list link (#140). The items the pantry covers are left
 * out (as on the list, unless "buy anyway"); with a shop, only that shop's.
 */
export interface SharedListData {
	kind: 'list';
	locale: string;
	/** The link's shop, or null for all shops. */
	shop: string | null;
	/** In the list's aisle order. */
	items: SharedListItem[];
	/** The aisles in list order. */
	aisles: string[];
	/** By item key, as on the list (#130). */
	densities: Record<string, Density>;
	revision: number;
}

/** A meal of a shared week (#140). */
export interface SharedPlanMeal {
	title: string;
	/** The id of its recipe under this link (`/s/<token>/r/<id>`), or null for a custom meal or a recipe that is gone. */
	recipeId: string | null;
	/** True for Redom leftovers of another meal. */
	leftovers: boolean;
}

export interface SharedPlanDay {
	date: string;
	/** By meal type id: the day's window, or "away" (null window kinds are left out). */
	windows: { mealTypeId: number; window: TimeWindow }[];
	meals: (SharedPlanMeal & { mealTypeId: number | null })[];
}

/** `/s/<token>` of a plan link (#140): this week by the server's date, Monday to Sunday. */
export interface SharedPlanData {
	kind: 'plan';
	locale: string;
	from: string;
	to: string;
	mealTypes: { id: number; name: string }[];
	days: SharedPlanDay[];
}
