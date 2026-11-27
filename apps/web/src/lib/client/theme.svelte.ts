import { themeCookie, type Theme } from '#lib/theme.ts';

/**
 * The theme chosen on this device since the page loaded (DESIGN.md §11 step 7b).
 * Null until `/settings` changes it: the layout then uses the server's value.
 * The layout data is not reloaded after a change (and a saved copy of it is old),
 * so the chosen value lives here.
 */
export const themeChoice = $state<{ chosen: Theme | null }>({ chosen: null });

/** Write the cookie, show the theme at once, and tell the layout (theme-color meta). */
export function applyTheme(theme: Theme): void {
	themeChoice.chosen = theme;
	try {
		document.cookie = themeCookie(theme);
	} catch {
		// Cookies blocked: the theme still applies until the page closes.
	}
	document.documentElement.dataset.theme = theme;
}
