import { describe, expect, it } from 'vitest';
import { CORE_VERSION } from '@dishdown/core';
import { getHealth } from './health';

describe('getHealth', () => {
	it('reports the core version and the SQLite version', () => {
		const health = getHealth();
		expect(health.status).toBe('ok');
		expect(health.core).toBe(CORE_VERSION);
		expect(health.sqlite).toMatch(/^3\.\d+\.\d+$/);
	});
});
