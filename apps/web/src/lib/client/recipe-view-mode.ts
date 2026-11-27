/** Per-device choice between the card grid and the compact list on the recipe index. */
export type ViewMode = 'grid' | 'list';

export const VIEW_MODE_KEY = 'dishdown.recipes.view.v1';

/** The stored mode, or `grid` when it is missing, unknown or storage is unavailable. */
export function readViewMode(storage: Storage | null): ViewMode {
	try {
		const value = storage?.getItem(VIEW_MODE_KEY);
		return value === 'list' ? 'list' : 'grid';
	} catch {
		return 'grid';
	}
}

export function writeViewMode(mode: ViewMode, storage: Storage | null): void {
	try {
		storage?.setItem(VIEW_MODE_KEY, mode);
	} catch {
		// Storage can be blocked or full: the choice then lasts only for this visit.
	}
}

/** `localStorage`, or null when even reading the property throws. */
export function browserStorage(): Storage | null {
	try {
		return localStorage;
	} catch {
		return null;
	}
}
