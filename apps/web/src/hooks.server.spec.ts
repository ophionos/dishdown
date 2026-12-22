import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import { allFeaturesOn, type FeatureFlags } from '#lib/feature-types.ts';
import type { Role } from '#lib/server/auth.ts';
import { routePath } from '#lib/server/route-path.ts';

const state = vi.hoisted(() => ({ role: 'read-only' as string, flags: {} as Record<string, boolean>, checked: [] as string[] }));

vi.mock('$app/env', () => ({ building: false }));
vi.mock('#lib/server/app-state.ts', () => ({
	getApp: async () => ({
		config: { language: 'en' },
		tokens: { verify: () => null },
		features: { effective: () => state.flags },
		auth: {
			check: async (path: string) => {
				state.checked.push(path);
				return { kind: 'user', userId: null, role: state.role };
			}
		}
	})
}));

const { handle } = await import('./hooks.server.ts');

/** Runs `handle`; `reached` is true when the request went on to its route. */
async function send(path: string, method = 'GET'): Promise<{ status: number; reached: boolean }> {
	const url = new URL(`http://localhost${path}`);
	const event = {
		url,
		request: new Request(url, { method }),
		cookies: { get: () => undefined },
		locals: {},
		getClientAddress: () => '127.0.0.1',
		platform: undefined
	} as unknown as RequestEvent;
	let reached = false;
	const response = await handle({
		event,
		resolve: async () => {
			reached = true;
			return new Response('route');
		}
	});
	return { status: response.status, reached };
}

function setUp(role: Role, flags: Partial<FeatureFlags> = {}): void {
	state.role = role;
	state.flags = { ...allFeaturesOn(), ...flags };
}

describe('routePath', () => {
	it('decodes as Kit does before it matches a route', () => {
		expect(routePath('/%61pi/tokens')).toBe('/api/tokens');
		expect(routePath('/recipes/a%C3%A7orda')).toBe('/recipes/açorda');
	});

	it('decodes once, and keeps an encoded slash', () => {
		expect(routePath('/%2561pi/tokens')).toBe('/%2561pi/tokens');
		expect(routePath('/api%2Ftokens')).toBe('/api%2Ftokens');
	});

	it('returns a malformed path as it is', () => {
		expect(routePath('/%61pi/%E0%A4%A')).toBe('/%61pi/%E0%A4%A');
	});
});

describe('handle, with an encoded path', () => {
	beforeEach(() => setUp('read-only'));
	afterEach(() => {
		state.checked.length = 0;
	});

	it.each(['/api/tokens', '/%61pi/tokens', '/api/%74okens', '/%61pi/tokens/', '/api/shares', '/%61pi/%73hares'])(
		'refuses a read-only GET of %s',
		async (path) => {
			expect(await send(path)).toEqual({ status: 403, reached: false });
		}
	);

	it('still lets a full sign-in reach the route', async () => {
		setUp('full');
		expect(await send('/%61pi/tokens')).toEqual({ status: 200, reached: true });
	});

	it.each(['/api/shares', '/%61pi/shares'])('answers 404 for %s with Share links off', async (path) => {
		setUp('full', { share: false });
		expect(await send(path)).toEqual({ status: 404, reached: false });
	});

	it.each(['/api/v1/list', '/%61pi/v1/list', '/%6Dcp'])('needs an API token for %s, whatever the sign-in', async (path) => {
		setUp('full');
		expect(await send(path)).toEqual({ status: 401, reached: false });
		expect(state.checked).toEqual([]);
	});

	it('needs a feed token for an encoded feed path', async () => {
		expect(await send('/%66eed/x.ics')).toEqual({ status: 404, reached: false });
		expect(state.checked).toEqual([]);
	});

	it('checks the sign-in on the decoded path', async () => {
		await send('/%6Cist');
		expect(state.checked).toEqual(['/list']);
	});
});
