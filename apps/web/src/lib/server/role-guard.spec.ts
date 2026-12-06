import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readOnlyAnswer, readOnlyGate, readOnlyOpAllowed } from './role-guard.ts';

const ROUTES = fileURLToPath(new URL('../../routes', import.meta.url));

/** Every `+server.ts` with a write method, as a request path (`[slug]` filled in). */
function writeRoutes(): string[] {
	const out: string[] = [];
	const walk = (dir: string): void => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const full = join(dir, entry.name);
			if (entry.isDirectory()) walk(full);
			else if (entry.name === '+server.ts' && /export (const|async function) (POST|PUT|PATCH|DELETE)\b/.test(readFileSync(full, 'utf8'))) {
				const route = '/' + relative(ROUTES, dir).split(sep).join('/');
				out.push(route.replace(/\[\.\.\.[^\]]+\]/g, 'a/b').replace(/\[[^\]]+\]/g, 'x'));
			}
		}
	};
	walk(ROUTES);
	return out.sort();
}

describe('readOnlyGate (#139)', () => {
	it('lets every request of the full role through', () => {
		for (const path of writeRoutes()) expect(readOnlyGate(path, 'POST', 'full')).toBe('pass');
	});

	it('refuses every write route of the app to a read-only request, but the list and nutrition', () => {
		const routes = writeRoutes();
		expect(routes).toContain('/api/plan');
		// API tokens and share links (#140) carry their own rights.
		const passed = routes.filter(
			(path) => !path.startsWith('/api/v1/') && path !== '/mcp' && !path.startsWith('/s/') && readOnlyGate(path, 'POST', 'read-only') === 'pass'
		);
		expect(passed).toEqual(['/api/list', '/api/nutrition']);
		for (const method of ['PUT', 'PATCH', 'DELETE']) expect(readOnlyGate('/api/recipes/x', method, 'read-only')).toBe('refuse');
	});

	it('lets reads through, but not the share and token lists', () => {
		for (const path of ['/', '/plan', '/list', '/recipes/x', '/api/list', '/api/list/events', '/api/plan', '/settings', '/api/offline-pages']) {
			expect(readOnlyGate(path, 'GET', 'read-only'), path).toBe('pass');
		}
		expect(readOnlyGate('/api/shares', 'GET', 'read-only')).toBe('refuse');
		expect(readOnlyGate('/api/tokens', 'GET', 'read-only')).toBe('refuse');
		expect(readOnlyGate('/api/tokens/', 'HEAD', 'read-only')).toBe('refuse');
	});

	it('leaves share paths to the share routes', () => {
		expect(readOnlyGate('/s/abc', 'POST', 'read-only')).toBe('pass');
	});
});

describe('readOnlyOpAllowed (#139)', () => {
	it('allows only check-offs on the list and the estimate in nutrition', () => {
		expect(readOnlyOpAllowed('/api/list', 'check', 'read-only')).toBe(true);
		for (const op of ['add', 'remove', 'removeChecked', 'clear', 'undo', 'setRecipe', 'pantryAdd', 'setAisle', 'setShop']) {
			expect(readOnlyOpAllowed('/api/list', op, 'read-only'), op).toBe(false);
		}
		expect(readOnlyOpAllowed('/api/nutrition', 'estimate', 'read-only')).toBe(true);
		for (const op of ['search', 'map', 'unmap', 'weight', 'sources']) expect(readOnlyOpAllowed('/api/nutrition', op, 'read-only'), op).toBe(false);
		expect(readOnlyOpAllowed('/api/list', 'clear', 'full')).toBe(true);
	});
});

describe('readOnlyAnswer', () => {
	it('is a JSON 403 with the code the client reads', async () => {
		const res = readOnlyAnswer();
		expect(res.status).toBe(403);
		expect(await res.json()).toMatchObject({ code: 'readOnlyUser' });
	});
});
