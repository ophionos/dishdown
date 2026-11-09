/**
 * Small sessionStorage helpers for per-page conveniences (ingredient
 * checkboxes). Every access is wrapped: storage can be blocked or missing,
 * and the page must work without it.
 */

export function checkedKey(slug: string): string {
	return `dishdown.checked.v1:${slug}`;
}

/** The parsed set of ids, or an empty set for missing or malformed data. */
export function parseIdList(raw: string | null): Set<string> {
	if (!raw) return new Set();
	try {
		const data: unknown = JSON.parse(raw);
		if (!Array.isArray(data)) return new Set();
		return new Set(data.filter((v): v is string => typeof v === 'string').slice(0, 1000));
	} catch {
		return new Set();
	}
}

export function readIdSet(key: string): Set<string> {
	try {
		return parseIdList(window.sessionStorage.getItem(key));
	} catch {
		return new Set();
	}
}

export function writeIdSet(key: string, ids: Iterable<string>): void {
	try {
		const list = [...ids];
		if (list.length === 0) window.sessionStorage.removeItem(key);
		else window.sessionStorage.setItem(key, JSON.stringify(list));
	} catch {
		// Not persisted; the checkboxes still work on this page.
	}
}
