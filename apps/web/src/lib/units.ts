/**
 * The unit system of amounts (#130). Shared by the server and the client: no
 * DOM and no server imports. The choice is per device, in a cookie, like the
 * theme and the UI language. The note never changes; only the display does.
 */
import type { UnitSystem } from '@dishdown/core';

export const UNITS_COOKIE = 'dishdown-units';

/** The `Set-Cookie` / `document.cookie` string. */
export function unitsCookie(system: UnitSystem): string {
	return `${UNITS_COOKIE}=${system}; Path=/; Max-Age=31536000; SameSite=Lax`;
}
