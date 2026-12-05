import { describe, expect, it } from 'vitest';
import { parseClockFormat, parseSettingsOp } from './settings-types.ts';

const bad = (input: unknown) => expect(typeof parseSettingsOp(input), JSON.stringify(input)).toBe('string');

describe('parseSettingsOp', () => {
	it('reads setClockFormat', () => {
		expect(parseSettingsOp({ op: 'setClockFormat', format: '12h' })).toEqual({ op: 'setClockFormat', format: '12h' });
		expect(parseSettingsOp({ op: 'setClockFormat', format: '24h', extra: 1 })).toEqual({ op: 'setClockFormat', format: '24h' });
	});

	it('reads setFeature', () => {
		expect(parseSettingsOp({ op: 'setFeature', feature: 'pantry', on: false })).toEqual({ op: 'setFeature', feature: 'pantry', on: false });
		bad({ op: 'setFeature', feature: 'recipes', on: false });
		bad({ op: 'setFeature', feature: 'pantry', on: 'no' });
		bad({ op: 'setFeature', feature: 'pantry' });
		bad({ op: 'setFeature', on: true });
	});

	it('refuses anything else', () => {
		bad(null);
		bad([]);
		bad('x');
		bad({});
		bad({ op: 'nope' });
		bad({ op: 'setClockFormat' });
		bad({ op: 'setClockFormat', format: '13h' });
		bad({ op: 'setClockFormat', format: 12 });
	});
});

describe('parseClockFormat', () => {
	it('reads an unknown value as 24h', () => {
		expect(parseClockFormat('12h')).toBe('12h');
		expect(parseClockFormat('24h')).toBe('24h');
		expect(parseClockFormat('x')).toBe('24h');
		expect(parseClockFormat(undefined)).toBe('24h');
	});
});
