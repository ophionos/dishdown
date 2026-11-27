import { describe, expect, it } from 'vitest';
import { REQUEST_ID } from '#lib/request-id.ts';
import { newRequestId, retryKey } from './retry-key.ts';

describe('retryKey', () => {
	it('keeps the id while the same action is retried', () => {
		let n = 0;
		const key = retryKey(() => `id-${++n}`);
		expect(key.idFor('add leite')).toBe('id-1');
		expect(key.idFor('add leite')).toBe('id-1');
	});

	it('gives a new id for another action', () => {
		let n = 0;
		const key = retryKey(() => `id-${++n}`);
		key.idFor('add leite');
		expect(key.idFor('add leite magro')).toBe('id-2');
	});

	it('gives a new id after the action settled', () => {
		let n = 0;
		const key = retryKey(() => `id-${++n}`);
		key.idFor('add leite');
		key.settle();
		expect(key.idFor('add leite')).toBe('id-2');
	});

	it('makes ids the server accepts', () => {
		const id = newRequestId();
		expect(id).toMatch(REQUEST_ID);
		expect(newRequestId()).not.toBe(id);
	});
});
