import { THEME_COOKIE, parseTheme, type Theme } from '#lib/theme.ts';
import type { LayoutServerLoad } from './$types';

/**
 * The signed-in user (DESIGN.md §11 step 7). The layout compares it with the
 * user that the device saw last and clears the old user's offline data.
 * Also the device's theme (step 7b), from its cookie.
 */
export const load: LayoutServerLoad = ({ locals, cookies }): { userId: string | null; theme: Theme } => ({
	userId: locals.userId,
	theme: parseTheme(cookies.get(THEME_COOKIE))
});
