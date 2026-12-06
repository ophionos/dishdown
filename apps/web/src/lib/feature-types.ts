/**
 * Household feature toggles (#124), shared by the server and the client. Recipes are always
 * on; every other area has a household setting. Pure: no imports from the app.
 *
 * A feature is *effective* when its own setting is on and every feature it needs is
 * effective. The stored (own) setting of a dependent is kept: List off, then on again,
 * restores the Pantry's own setting. Turning a feature off never deletes data.
 */
export const FEATURES = ['plan', 'list', 'pantry', 'nutrition', 'cookHistory', 'suggest', 'share', 'aiImport'] as const;

export type Feature = (typeof FEATURES)[number];

export type FeatureFlags = Record<Feature, boolean>;

/** The features that a feature needs (direct needs only). */
export const FEATURE_NEEDS: Readonly<Record<Feature, readonly Feature[]>> = {
	plan: [],
	list: [],
	pantry: ['list'],
	nutrition: [],
	cookHistory: [],
	suggest: ['plan'],
	share: [],
	aiImport: []
};

export function isFeature(value: unknown): value is Feature {
	return typeof value === 'string' && (FEATURES as readonly string[]).includes(value);
}

export function allFeaturesOn(): FeatureFlags {
	return Object.fromEntries(FEATURES.map((f) => [f, true])) as FeatureFlags;
}

/** The own settings with the needs applied. */
export function effectiveFeatures(own: FeatureFlags): FeatureFlags {
	const done = new Map<Feature, boolean>();
	const resolve = (f: Feature): boolean => {
		const known = done.get(f);
		if (known !== undefined) return known;
		const on = own[f] && FEATURE_NEEDS[f].every((need) => resolve(need));
		done.set(f, on);
		return on;
	};
	return Object.fromEntries(FEATURES.map((f) => [f, resolve(f)])) as FeatureFlags;
}

/** The stored value: a JSON array of the ids that are off. Anything invalid is ignored, so a bad value means "all on". */
export function parseFeaturesOff(value: string | undefined): Set<Feature> {
	if (value === undefined) return new Set();
	let parsed: unknown;
	try {
		parsed = JSON.parse(value);
	} catch {
		return new Set();
	}
	if (!Array.isArray(parsed)) return new Set();
	return new Set(parsed.filter(isFeature));
}

/** `/plan` and `/plan/x` are below `/plan`; `/planner` is not. */
function below(pathname: string, base: string): boolean {
	return pathname === base || pathname.startsWith(base + '/');
}

const HISTORY_PATH = /^\/api\/recipes\/[^/]+\/history(\/|$)/;

/** The feature that a request path belongs to, by whole segments, or null. `/mcp` and `/api/import` are decided per tool and per branch. */
export function featureOfPath(pathname: string): Feature | null {
	if (below(pathname, '/plan') || below(pathname, '/api/plan') || below(pathname, '/feed') || below(pathname, '/api/v1/plan')) return 'plan';
	if (below(pathname, '/list') || below(pathname, '/api/list') || below(pathname, '/api/v1/list')) return 'list';
	if (below(pathname, '/pantry') || below(pathname, '/api/pantry') || below(pathname, '/api/v1/pantry')) return 'pantry';
	if (below(pathname, '/api/nutrition')) return 'nutrition';
	if (HISTORY_PATH.test(pathname)) return 'cookHistory';
	if (below(pathname, '/api/suggest')) return 'suggest';
	if (below(pathname, '/s') || below(pathname, '/api/shares')) return 'share';
	return null;
}

/** A page route: its load throws the 404 itself, so the normal error page renders. */
function isPageRoute(pathname: string): boolean {
	const path = pathname.endsWith('/__data.json') ? pathname.slice(0, -'/__data.json'.length) : pathname;
	if (path === '/plan' || path === '/list' || path === '/pantry') return true;
	// A share link's page, and a recipe of a shared week (#140).
	return /^\/s\/[^/]+(\/r\/[^/]+)?$/.test(path);
}

/**
 * What `handle` does with a request path: `pass` (on to `resolve`), or a 404 without calling it
 * in the shape of the path: `json` (`/api/...`, with the code `featureOff`), `feed` (the calendar feed, with its
 * headers) or `plain`.
 */
export type FeatureGate = 'pass' | 'json' | 'feed' | 'plain';

export function featureGate(pathname: string, flags: FeatureFlags): FeatureGate {
	const feature = featureOfPath(pathname);
	if (feature === null || flags[feature]) return 'pass';
	if (isPageRoute(pathname)) return 'pass';
	if (below(pathname, '/api')) return 'json';
	if (below(pathname, '/feed')) return 'feed';
	return 'plain';
}
