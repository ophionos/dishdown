import { describe, expect, it } from 'vitest';
import { stepNumberStart } from './step-numbers.ts';

const groups = [{ steps: ['a', 'b'] }, { steps: [] }, { steps: ['c', 'd', 'e'] }, { steps: ['f'] }];

describe('stepNumberStart', () => {
	it('starts the first group at 1', () => {
		expect(stepNumberStart(groups, 0)).toBe(1);
	});

	it('counts the steps of the groups before', () => {
		expect(stepNumberStart(groups, 1)).toBe(3);
		expect(stepNumberStart(groups, 2)).toBe(3);
		expect(stepNumberStart(groups, 3)).toBe(6);
	});
});
