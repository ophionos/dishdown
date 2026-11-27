/**
 * The UI language of the page, for components (DESIGN.md §11 step 7b).
 * `{t().nav.recipes}` in markup. The language is the one the device chose on
 * /settings since the page loaded, else the layout data's `language` (the
 * cookie, else `DISHDOWN_LANGUAGE`).
 *
 * On the server this module's state is shared by every request, so the server
 * reads `page.data.language` only; the chosen value is set and read only in
 * the browser.
 */
import { browser } from '$app/env';
import { page } from '$app/state';
import { messagesFor, type Messages } from './index.ts';
import { DEFAULT_LANGUAGE, languageCookie, parseLanguage, type Language } from './languages.ts';

/** Null until /settings changes it. The layout data is not reloaded after a change. */
const languageChoice = $state<{ chosen: Language | null }>({ chosen: null });

export function currentLanguage(): Language {
	if (browser && languageChoice.chosen) return languageChoice.chosen;
	return parseLanguage(page.data.language) ?? DEFAULT_LANGUAGE;
}

export function t(): Messages {
	return messagesFor(currentLanguage());
}

/**
 * A page (and its `__data.json`) from the service worker cache carries the
 * language it was saved with. After mount, the layout calls this: when the
 * cookie names another language, the UI switches to it. Not during render:
 * the first render must match the HTML, or hydration breaks.
 */
export function syncLanguageFromCookie(): void {
	const m = /(?:^|; )dishdown-language=([^;]*)/.exec(document.cookie);
	const fromCookie = parseLanguage(m ? decodeURIComponent(m[1]) : null);
	if (fromCookie && fromCookie !== currentLanguage()) applyLanguage(fromCookie);
}

/** Write the cookie, switch the UI at once, and set `<html lang>`. Browser only. */
export function applyLanguage(lang: Language): void {
	languageChoice.chosen = lang;
	try {
		document.cookie = languageCookie(lang);
	} catch {
		// Cookies blocked: the language still applies until the page closes.
	}
	document.documentElement.lang = lang;
}
