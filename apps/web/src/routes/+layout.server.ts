import { getApp } from '#lib/server/app-state.ts';
import { LANGUAGE_COOKIE, parseLanguage, type Language } from '#lib/i18n/languages.ts';
import { THEME_COOKIE, parseTheme, type Theme } from '#lib/theme.ts';
import type { LayoutServerLoad } from './$types';

/**
 * The signed-in user (DESIGN.md §11 step 7). The layout compares it with the
 * user that the device saw last and clears the old user's offline data.
 * Also the device's theme and UI language (step 7b), from their cookies; the
 * language falls back to `DISHDOWN_LANGUAGE`.
 */
export const load: LayoutServerLoad = async ({
	locals,
	cookies
}): Promise<{ userId: string | null; theme: Theme; language: Language }> => ({
	userId: locals.userId,
	theme: parseTheme(cookies.get(THEME_COOKIE)),
	language: parseLanguage(cookies.get(LANGUAGE_COOKIE)) ?? (await getApp()).config.language
});
