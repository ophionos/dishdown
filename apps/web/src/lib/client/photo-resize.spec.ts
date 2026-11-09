import { describe, expect, it } from 'vitest';
import { fitWithin, RESIZE_STEPS } from './photo-resize.ts';

describe('fitWithin', () => {
	it('shrinks the longest side to the maximum and keeps the ratio', () => {
		expect(fitWithin(4032, 3024, 1600)).toEqual({ width: 1600, height: 1200 });
		expect(fitWithin(3024, 4032, 1600)).toEqual({ width: 1200, height: 1600 });
	});

	it('never enlarges and never returns 0', () => {
		expect(fitWithin(640, 480, 1600)).toEqual({ width: 640, height: 480 });
		expect(fitWithin(10_000, 1, 800)).toEqual({ width: 800, height: 1 });
	});

	it('tries smaller sizes and qualities in order', () => {
		for (let i = 1; i < RESIZE_STEPS.length; i++) {
			const [side, q] = RESIZE_STEPS[i]!;
			const [prevSide, prevQ] = RESIZE_STEPS[i - 1]!;
			expect(side <= prevSide && q <= prevQ && (side < prevSide || q < prevQ)).toBe(true);
		}
	});
});
