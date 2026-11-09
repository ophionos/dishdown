import { describe, expect, it } from 'vitest';
import { CORE_VERSION } from '@dishdown/core';
import { getHealth } from './health';

describe('getHealth', () => {
	it('reports the core version, the SQLite version and the recipe count', () => {
		const health = getHealth(5);
		expect(health.status).toBe('ok');
		expect(health.core).toBe(CORE_VERSION);
		expect(health.sqlite).toMatch(/^3\.\d+\.\d+$/);
		expect(health.recipes).toBe(5);
	});
});
