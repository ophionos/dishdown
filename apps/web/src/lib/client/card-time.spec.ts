import { describe, expect, it } from 'vitest';
import { cardTime } from './card-time.ts';

describe('cardTime', () => {
	it('shows the total when there is one', () => {
		expect(cardTime({ prep: 10, cook: 20, total: 45 })).toEqual({ kind: 'total', minutes: 45 });
	});

	it('shows prep alone when it is the only time', () => {
		expect(cardTime({ prep: 15, cook: null, total: null })).toEqual({ kind: 'prep', minutes: 15 });
	});

	it('shows cook alone when it is the only time', () => {
		expect(cardTime({ prep: null, cook: 30, total: null })).toEqual({ kind: 'cook', minutes: 30 });
	});

	it('shows nothing without a time', () => {
		expect(cardTime({ prep: null, cook: null, total: null })).toBeNull();
	});

	it('treats 0 as no time, as the card did before', () => {
		expect(cardTime({ prep: 0, cook: null, total: 0 })).toBeNull();
		expect(cardTime({ prep: 0, cook: 25, total: null })).toEqual({ kind: 'cook', minutes: 25 });
	});
});
