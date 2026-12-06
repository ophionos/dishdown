/**
 * The routes that `handle` lets through for a read-only request (#139) check
 * the op themselves. These call the real handlers, so a route that forgets the
 * check fails here (it once did: the list route took `add` and `clear`).
 */
import { isHttpError } from '@sveltejs/kit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { POST as listPost } from '../../routes/api/list/+server.ts';
import { POST as nutritionPost } from '../../routes/api/nutrition/+server.ts';
import type { AppState } from './app-state.ts';
import type { Role } from './auth.ts';
import { startNotesApp } from './test-helpers.ts';

const STATE = Symbol.for('dishdown.app-state');

let app: AppState;
let cleanup: () => Promise<void>;

beforeEach(async () => {
	({ app, cleanup } = await startNotesApp({ 'Bolo.md': '# Bolo\n\n---\n\n- *2 chávenas* farinha\n\n---\n\n1. Misture.\n' }));
	(globalThis as Record<symbol, unknown>)[STATE] = Promise.resolve(app);
});

afterEach(async () => {
	delete (globalThis as Record<symbol, unknown>)[STATE];
	await cleanup();
});

type Handler = (event: never) => Promise<Response>;

/** The status a handler answers (a thrown HTTP error included) and its error code. */
async function call(handler: Handler, body: unknown, role: Role): Promise<{ status: number; code?: string }> {
	const event = {
		request: new Request('http://localhost/', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
		locals: { userId: null, role }
	};
	try {
		const res = await handler(event as never);
		return { status: res.status };
	} catch (e) {
		if (isHttpError(e)) return { status: e.status, code: (e.body as { code?: string }).code };
		throw e;
	}
}

describe('read-only routes (#139)', () => {
	it('the list takes only check-offs from a read-only request', async () => {
		await call(listPost as Handler, { op: 'add', text: 'leite' }, 'full');
		const key = app.grocery.list().items[0]!.key;
		expect(await call(listPost as Handler, { op: 'check', key, checked: true }, 'read-only')).toEqual({ status: 200 });
		expect(app.grocery.list().items[0]!.checked).toBe(true);
		for (const op of [{ op: 'add', text: 'pão' }, { op: 'clear' }, { op: 'remove', key }, { op: 'checkAll', checked: false }]) {
			expect(await call(listPost as Handler, op, 'read-only'), op.op).toEqual({ status: 403, code: 'readOnlyUser' });
		}
		expect(app.grocery.list().items.map((i) => i.name)).toEqual(['leite']);
		expect(app.grocery.list().items[0]!.checked).toBe(true);
	});

	it('nutrition takes only the estimate from a read-only request', async () => {
		expect((await call(nutritionPost as Handler, { op: 'estimate', path: 'Bolo.md' }, 'read-only')).status).toBe(200);
		expect(await call(nutritionPost as Handler, { op: 'weight', key: 'farinha', unit: 'ml', grams: 0.5 }, 'read-only')).toEqual({
			status: 403,
			code: 'readOnlyUser'
		});
	});
});
