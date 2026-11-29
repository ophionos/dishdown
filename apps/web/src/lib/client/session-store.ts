/**
 * Small sessionStorage helpers for per-page conveniences (ingredient
 * checkboxes). Every access is wrapped: storage can be blocked or missing,
 * and the page must work without it.
 */

export function checkedKey(slug: string): string {
	return `dishdown.checked.v1:${slug}`;
}

export function cookStepKey(slug: string): string {
	return `dishdown.cookStep.v1:${slug}`;
}

/** The saved step index of a recipe (not clamped), or 0 for missing or malformed data. */
export function readCookStep(slug: string): number {
	try {
		const n = Number(window.sessionStorage.getItem(cookStepKey(slug)));
		return Number.isInteger(n) && n > 0 ? n : 0;
	} catch {
		return 0;
	}
}

export function writeCookStep(slug: string, index: number): void {
	try {
		if (index <= 0) window.sessionStorage.removeItem(cookStepKey(slug));
		else window.sessionStorage.setItem(cookStepKey(slug), String(index));
	} catch {
		// Not persisted; the step view still works on this page.
	}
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
