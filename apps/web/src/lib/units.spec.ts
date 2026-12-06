import { UNIT_SYSTEMS, parseUnitSystem } from '@dishdown/core';
import { describe, expect, it } from 'vitest';
import { UNITS_COOKIE, unitsCookie } from './units.ts';

describe('unitsCookie', () => {
	it('builds a one year cookie for the whole site, like the theme', () => {
		expect(unitsCookie('metric')).toBe(`${UNITS_COOKIE}=metric; Path=/; Max-Age=31536000; SameSite=Lax`);
	});

	it('round-trips every system through parseUnitSystem', () => {
		for (const s of UNIT_SYSTEMS) {
			const value = unitsCookie(s).split(';')[0]!.slice(UNITS_COOKIE.length + 1);
			expect(parseUnitSystem(value)).toBe(s);
		}
	});

	it('reads an unknown value as written', () => {
		for (const v of [undefined, null, '', 'imperial', 'US', '__proto__']) expect(parseUnitSystem(v)).toBe('as-written');
	});
});
