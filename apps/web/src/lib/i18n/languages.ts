/**
 * UI languages (DESIGN.md §11 step 7b, **Decided**). Shared by the server and
 * the client: no DOM and no server imports. The UI language is not the recipe
 * locale: `DISHDOWN_LOCALE` parses recipes and names grocery categories,
 * `DISHDOWN_LANGUAGE` is the default language of the interface, and a device
 * can pick another on /settings (a cookie, like the theme).
 */

export const LANGUAGES = ['en', 'pt-PT'] as const;
export type Language = (typeof LANGUAGES)[number];

export const DEFAULT_LANGUAGE: Language = 'en';

export const LANGUAGE_COOKIE = 'dishdown-language';

/** Each language in its own words, for the /settings choice. Never translated. */
export const LANGUAGE_NAMES: Record<Language, string> = {
	en: 'English',
	'pt-PT': 'Português (Portugal)'
};

/** The language for an exact id, else null (case matters: BCP 47 ids are written as here). */
export function parseLanguage(value: unknown): Language | null {
	return LANGUAGES.find((l) => l === value) ?? null;
}

/** The `Set-Cookie` / `document.cookie` string (the same attributes as `themeCookie`). */
export function languageCookie(lang: Language): string {
	return `${LANGUAGE_COOKIE}=${lang}; Path=/; Max-Age=31536000; SameSite=Lax`;
}
