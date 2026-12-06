import { describe, expect, it } from 'vitest';
import { canChange } from './role.ts';

describe('canChange', () => {
	it('lets a full sign-in change things', () => {
		expect(canChange('full')).toBe(true);
	});

	it('hides changes from a read-only sign-in', () => {
		expect(canChange('read-only')).toBe(false);
	});

	it('does not hide anything when the layout data has no role', () => {
		expect(canChange(undefined)).toBe(true);
		expect(canChange(null)).toBe(true);
	});
});
