import { describe, expect, it } from 'vitest';
import { fromParts, hourOptions, minuteOptions, toParts } from './clock-parts.ts';

describe('toParts', () => {
	it('splits the 24h clock', () => {
		expect(toParts(810, '24h')).toEqual({ hour: 13, minute: 30 });
		expect(toParts(0, '24h')).toEqual({ hour: 0, minute: 0 });
		expect(toParts(1439, '24h')).toEqual({ hour: 23, minute: 59 });
	});

	it('splits the 12h clock', () => {
		expect(toParts(810, '12h')).toEqual({ hour: 1, minute: 30, meridiem: 'PM' });
		expect(toParts(545, '12h')).toEqual({ hour: 9, minute: 5, meridiem: 'AM' });
		expect(toParts(0, '12h')).toEqual({ hour: 12, minute: 0, meridiem: 'AM' });
		expect(toParts(720, '12h')).toEqual({ hour: 12, minute: 0, meridiem: 'PM' });
		expect(toParts(1440, '12h')).toEqual({ hour: 12, minute: 0, meridiem: 'AM' });
	});
});

describe('fromParts', () => {
	it('joins the 24h clock', () => {
		expect(fromParts({ hour: 13, minute: 30 }, '24h')).toBe(810);
		expect(fromParts({ hour: 0, minute: 0 }, '24h')).toBe(0);
		expect(fromParts({ hour: 24, minute: 0 }, '24h')).toBeNull();
	});

	it('joins the 12h clock', () => {
		expect(fromParts({ hour: 1, minute: 30, meridiem: 'PM' }, '12h')).toBe(810);
		expect(fromParts({ hour: 12, minute: 0, meridiem: 'AM' }, '12h')).toBe(0);
		expect(fromParts({ hour: 12, minute: 0, meridiem: 'PM' }, '12h')).toBe(720);
		expect(fromParts({ hour: 0, minute: 0, meridiem: 'PM' }, '12h')).toBeNull();
		expect(fromParts({ hour: 13, minute: 0, meridiem: 'PM' }, '12h')).toBeNull();
	});

	it('is null while a part is missing', () => {
		expect(fromParts({ hour: null, minute: 0 }, '24h')).toBeNull();
		expect(fromParts({ hour: 1, minute: null, meridiem: 'AM' }, '12h')).toBeNull();
		expect(fromParts({ hour: 1, minute: 0, meridiem: null }, '12h')).toBeNull();
		expect(fromParts({ hour: 1, minute: 0 }, '12h')).toBeNull();
	});

	it('round-trips every minute of the day in both formats', () => {
		for (let m = 0; m < 1440; m++) {
			expect(fromParts(toParts(m, '24h'), '24h')).toBe(m);
			expect(fromParts(toParts(m, '12h'), '12h')).toBe(m);
		}
	});
});

describe('options', () => {
	it('lists the hours', () => {
		expect(hourOptions('24h')).toHaveLength(24);
		expect(hourOptions('24h')[0]).toBe(0);
		expect(hourOptions('12h')).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
	});

	it('steps minutes by 5 and keeps an off-step current minute', () => {
		expect(minuteOptions(null)).toEqual([0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55]);
		expect(minuteOptions(30)).toHaveLength(12);
		const withOdd = minuteOptions(7);
		expect(withOdd).toHaveLength(13);
		expect(withOdd.slice(0, 4)).toEqual([0, 5, 7, 10]);
	});
});
