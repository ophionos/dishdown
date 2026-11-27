import { describe, expect, it } from 'vitest';
import { THEMES, THEME_COOKIE, THEME_COLORS, parseTheme, themeCookie } from './theme.ts';

describe('parseTheme', () => {
	it('accepts every known theme', () => {
		for (const t of THEMES) expect(parseTheme(t)).toBe(t);
	});

	it('falls back to system', () => {
		for (const v of [undefined, null, '', 'Dark', 'sepia', 'dark; x=1', '__proto__'])
			expect(parseTheme(v)).toBe('system');
	});
});

describe('themeCookie', () => {
	it('builds a one year cookie for the whole site', () => {
		expect(themeCookie('amoled')).toBe(`${THEME_COOKIE}=amoled; Path=/; Max-Age=31536000; SameSite=Lax`);
	});
});

describe('THEME_COLORS', () => {
	it('has a colour for every forced theme', () => {
		expect(Object.keys(THEME_COLORS).sort()).toEqual(['amoled', 'dark', 'eink', 'light']);
	});
});
