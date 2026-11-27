/**
 * Themes (DESIGN.md §11 step 7b, **Decided**). Shared by the server and the
 * client: no DOM and no server imports. The choice is per device, in a cookie,
 * so the server renders `<html data-theme>` and the page does not flash.
 */

export const THEMES = ['system', 'light', 'dark', 'amoled', 'eink'] as const;
export type Theme = (typeof THEMES)[number];

export const THEME_COOKIE = 'dishdown-theme';

/** The `--bg` of each forced theme, for the `theme-color` meta. `system` has two (see the layout). */
export const THEME_COLORS = {
	light: '#faf7f2',
	dark: '#161412',
	amoled: '#000000',
	eink: '#ffffff'
} as const;

export function parseTheme(value: string | undefined | null): Theme {
	return THEMES.find((t) => t === value) ?? 'system';
}

/** The `Set-Cookie` / `document.cookie` string. */
export function themeCookie(theme: Theme): string {
	return `${THEME_COOKIE}=${theme}; Path=/; Max-Age=31536000; SameSite=Lax`;
}
