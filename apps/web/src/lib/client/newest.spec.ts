import { describe, expect, it } from 'vitest';
import { newestOf } from './newest.ts';

const at = (revision: number, from = '2026-11-23') => ({ revision, from });
const sameWeek = (a: { from: string }, b: { from: string }) => a.from === b.from;

describe('newestOf', () => {
	it('shows the load data when there is no POST answer', () => {
		const loaded = at(5);
		expect(newestOf(loaded, null)).toBe(loaded);
	});

	it('keeps a newer POST answer over an older load that finished later', () => {
		const posted = at(7);
		expect(newestOf(at(6), posted)).toBe(posted);
	});

	it('takes the load data when it is as new or newer', () => {
		const same = at(7);
		expect(newestOf(same, at(7))).toBe(same);
		const newer = at(8);
		expect(newestOf(newer, at(7))).toBe(newer);
	});

	it('never shows a POST answer for another view', () => {
		const loaded = at(3, '2026-11-30');
		expect(newestOf(loaded, at(9, '2026-11-23'), sameWeek)).toBe(loaded);
	});
});
