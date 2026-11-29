import { isHttpError } from '@sveltejs/kit';
import { describe, expect, it } from 'vitest';
import { readJson } from './read-json.ts';

const post = (body: string) => new Request('http://localhost/api/x', { method: 'POST', body });

describe('readJson', () => {
	it('returns the value of a JSON body', async () => {
		expect(await readJson(post('{"a":[1,2]}'))).toEqual({ a: [1, 2] });
	});

	it('throws a 400 with the badRequest code when the body is not JSON', async () => {
		const err = await readJson(post('not json')).catch((e: unknown) => e);
		expect(isHttpError(err)).toBe(true);
		if (!isHttpError(err)) return;
		expect(err.status).toBe(400);
		expect(err.body).toMatchObject({ message: 'The body must be JSON.', code: 'badRequest' });
	});

	it('throws the same 400 for an empty body', async () => {
		const err = await readJson(post('')).catch((e: unknown) => e);
		expect(isHttpError(err) && err.status).toBe(400);
	});
});
