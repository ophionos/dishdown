import { getApp } from '#lib/server/app-state.ts';
import { LANGUAGE_COOKIE, parseLanguage, type Language } from '#lib/i18n/languages.ts';
import { THEME_COOKIE, parseTheme, type Theme } from '#lib/theme.ts';
import { UNITS_COOKIE } from '#lib/units.ts';
import { parseUnitSystem, type ClockFormat, type UnitSystem } from '@dishdown/core';
import type { FeatureFlags } from '#lib/feature-types.ts';
import type { Role } from '#lib/server/auth.ts';
import type { LayoutServerLoad } from './$types';

/**
 * The signed-in user. The layout compares it with the
 * user that the device saw last and clears the old user's offline data.
 * Its role (#139): a read-only page hides the controls of changes the server refuses.
 * Also the device's theme, UI language and unit system (#130), from their
 * cookies; the language falls back to `DISHDOWN_LANGUAGE`, the units to
 * `as-written`. And the household's clock format
 * (#65, `display.clockFormat`), so the server renders the plan windows with it;
 * the settings page invalidates `dishdown:display` after a change. And the effective feature
 * flags (#124): the nav and the pages hide what is off.
 */
export const load: LayoutServerLoad = async ({
	locals,
	cookies,
	depends
}): Promise<{
	userId: string | null;
	role: Role;
	theme: Theme;
	language: Language;
	units: UnitSystem;
	clockFormat: ClockFormat;
	features: FeatureFlags;
}> => {
	depends('dishdown:display');
	const app = await getApp();
	return {
		userId: locals.userId,
		role: locals.role,
		theme: parseTheme(cookies.get(THEME_COOKIE)),
		language: parseLanguage(cookies.get(LANGUAGE_COOKIE)) ?? app.config.language,
		units: parseUnitSystem(cookies.get(UNITS_COOKIE)),
		clockFormat: app.display.clockFormat(),
		features: app.features.effective()
	};
};
