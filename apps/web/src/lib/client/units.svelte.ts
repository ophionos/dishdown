/**
 * The unit system of this device (#130), for components: `currentUnits()`.
 * It is the value chosen on /settings since the page loaded, else the layout
 * data's `units` (the cookie). The layout data is not reloaded after a change,
 * so the chosen value lives here. Modelled on `i18n/use.svelte.ts`.
 */
import { browser } from '$app/env';
import { page } from '$app/state';
import { parseUnitSystem, type UnitSystem } from '@dishdown/core';
import { UNITS_COOKIE, unitsCookie } from '#lib/units.ts';

/** Null until /settings changes it (or the cookie is read after mount). */
const unitsChoice = $state<{ chosen: UnitSystem | null }>({ chosen: null });

export function currentUnits(): UnitSystem {
	if (browser && unitsChoice.chosen) return unitsChoice.chosen;
	return parseUnitSystem((page.data as { units?: unknown }).units);
}

/**
 * A page (and its `__data.json`) from the service worker cache carries the
 * units it was saved with. After mount, the layout calls this: when the cookie
 * names another system, the page switches to it. Not during render: the first
 * render must match the HTML, or hydration breaks.
 */
export function syncUnitsFromCookie(): void {
	const m = new RegExp(`(?:^|; )${UNITS_COOKIE}=([^;]*)`).exec(document.cookie);
	const fromCookie = parseUnitSystem(m ? decodeURIComponent(m[1]!) : null);
	if (fromCookie !== currentUnits()) unitsChoice.chosen = fromCookie;
}

/** Write the cookie and switch the amounts at once. Browser only. */
export function applyUnits(system: UnitSystem): void {
	unitsChoice.chosen = system;
	try {
		document.cookie = unitsCookie(system);
	} catch {
		// Cookies blocked: the choice still applies until the page closes.
	}
}
