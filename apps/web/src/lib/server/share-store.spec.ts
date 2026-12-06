import { cp, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { isHttpError } from '@sveltejs/kit';
import { addDays, todayPlanDate } from '@dishdown/core';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MAX_SHARES_PER_KIND, MAX_SHARES_PER_RECIPE, SHARE_DEFAULT_USER, SHARE_TOKEN, isSharePath, parseShareOp } from '#lib/share-types.ts';
import { startApp, type AppState } from './app-state.ts';
import { serveImage } from './images.ts';
import { recipePageView } from './recipe-view.ts';
import { planRecipeId, ShareError } from './share-store.ts';
import { migrate } from './db.ts';
import { applyListOp } from './list-op.ts';
import { requireShare, sharedCheck, sharedListData, sharedPlanData } from './shared-pages.ts';
import { capturingLogger, EXAMPLES_DATA_DIR } from './test-helpers.ts';

// Writes go to a temp copy of examples/pt-PT, never to examples/ itself.
let dir: string;
let app: AppState;
let clock: Date;

const ARROZ = 'arroz-de-tomate-com-ovo'; // hero image in images/, wikilinks to two recipes
const LEMON = 'lemon-yogurt-cake'; // an embedded image next to the note
const SOPA = 'sopa-de-legumes';
const DAY = 86_400_000;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), 'dd-share-'));
	await cp(EXAMPLES_DATA_DIR, dir, { recursive: true, filter: (src) => !src.endsWith('.db') });
	clock = new Date('2026-11-16T12:00:00.000Z');
	app = await startApp({
		env: { DISHDOWN_DATA_DIR: dir, DISHDOWN_LOCALE: 'pt-PT' },
		watch: false,
		log: capturingLogger(),
		database: ':memory:',
		now: () => clock
	});
});

afterEach(async () => {
	app.close();
	await rm(dir, { recursive: true, force: true });
});

function throwsShare(fn: () => unknown): ShareError {
	try {
		fn();
	} catch (e) {
		if (e instanceof ShareError) return e;
		throw e;
	}
	throw new Error('Expected a ShareError.');
}

describe('ShareStore: links', () => {
	it('creates a link with a 128-bit token and the chosen expiry', () => {
		const week = app.shares.create(ARROZ, '7d', 'ana');
		expect(week.token).toMatch(SHARE_TOKEN);
		expect(Buffer.from(week.token, 'base64url')).toHaveLength(16);
		expect(week).toMatchObject({
			recipeTitle: 'Arroz de tomate com ovo',
			recipeSlug: ARROZ,
			createdAt: '2026-11-16T12:00:00.000Z',
			expiresAt: '2026-11-23T12:00:00.000Z',
			createdBy: 'ana'
		});
		expect(app.shares.create(ARROZ, '1d', null).expiresAt).toBe('2026-11-17T12:00:00.000Z');
		expect(app.shares.create(ARROZ, '30d', null).expiresAt).toBe('2026-12-16T12:00:00.000Z');
		expect(app.shares.create(ARROZ, 'never', null).expiresAt).toBeNull();
		const tokens = app.shares.forRecipe('Arroz de tomate com ovo.md').map((l) => l.token);
		expect(new Set(tokens).size).toBe(4);
	});

	it('lists the links of one recipe and all links', () => {
		const a = app.shares.create(ARROZ, '7d', null);
		clock = new Date(clock.getTime() + 1000);
		const b = app.shares.create(LEMON, '7d', null);
		expect(app.shares.forRecipe('Arroz de tomate com ovo.md').map((l) => l.token)).toEqual([a.token]);
		expect(app.shares.all().map((l) => l.token)).toEqual([b.token, a.token]); // newest first
	});

	it('refuses an unknown recipe and more links than the limit', () => {
		expect(throwsShare(() => app.shares.create('no-such-recipe', '7d', null)).status).toBe(404);
		for (let i = 0; i < MAX_SHARES_PER_RECIPE; i++) app.shares.create(SOPA, 'never', null);
		expect(throwsShare(() => app.shares.create(SOPA, '7d', null)).status).toBe(409);
		expect(throwsShare(() => app.shares.create(SOPA, '7d', null))).toMatchObject({ code: 'tooManyShares', params: { max: MAX_SHARES_PER_RECIPE } });
		expect(app.shares.create(LEMON, '7d', null).recipeSlug).toBe(LEMON); // the limit is per recipe
	});

	it('resolves only an active link: not a revoked, expired, unknown or malformed token', () => {
		const link = app.shares.create(ARROZ, '1d', null);
		expect(app.shares.resolve(link.token)?.slug).toBe(ARROZ);
		expect(app.shares.resolve('A'.repeat(22))).toBeNull();
		expect(app.shares.resolve(`${link.token}x`)).toBeNull();
		expect(app.shares.resolve('')).toBeNull();
		expect(app.shares.resolve("' OR 1=1 --")).toBeNull();

		clock = new Date(clock.getTime() + DAY - 1);
		expect(app.shares.sharedView(link.token)).not.toBeNull();
		clock = new Date(clock.getTime() + 1); // the expiry instant itself is too late
		expect(app.shares.resolve(link.token)).toBeNull();
		expect(app.shares.sharedView(link.token)).toBeNull();
		expect(app.shares.sharedImage(link.token, 'arroz-de-tomate.svg')).toBe(false);
		expect(app.shares.all()).toEqual([]); // and the row is gone

		const second = app.shares.create(ARROZ, 'never', null);
		clock = new Date(clock.getTime() + 3650 * DAY);
		expect(app.shares.sharedView(second.token)).not.toBeNull();
		app.shares.apply({ op: 'revoke', token: second.token }, null);
		expect(app.shares.sharedView(second.token)).toBeNull();
		expect(app.shares.sharedImage(second.token, 'arroz-de-tomate.svg')).toBe(false);
		app.shares.revoke(second.token); // a repeated revoke is harmless
	});

	it('stops when the note is gone, and keeps the row for the settings list', async () => {
		const link = app.shares.create(SOPA, 'never', null);
		await rm(join(dir, 'recipes', 'Sopa de legumes.md'));
		await app.index.sync();
		expect(app.shares.sharedView(link.token)).toBeNull();
		expect(app.shares.all()).toMatchObject([{ token: link.token, recipeSlug: null, recipeTitle: 'Sopa de legumes' }]);
	});
});

describe('ShareStore: the public view', () => {
	it('shows the recipe and leaves out what is private', async () => {
		await app.history.apply(ARROZ, { op: 'add', date: '2026-11-10', note: 'Segredo da casa', photo: null }, 'ana');
		const link = app.shares.create(ARROZ, '7d', null);
		const view = app.shares.sharedView(link.token)!;
		const full = recipePageView(app.index, ARROZ, 'pt-PT')!;

		expect(view.title).toBe('Arroz de tomate com ovo');
		expect(view.ingredientGroups).toEqual(full.ingredientGroups);
		expect(view.instructionGroups).toEqual(full.instructionGroups);
		expect(view.servings).toBe(4);
		expect(view.meta.times).toEqual(full.meta.times);

		expect(full.history).toHaveLength(1);
		expect(full.meta.cookedCount).toBe(1);
		expect(view.history).toEqual([]);
		expect(view.meta).toMatchObject({ favorite: false, cookedCount: 0, lastMade: null });
		expect(view.path).toBe('');
		expect(view.slug).toBe(link.token);
		expect(Object.keys(view.frontmatter).every((k) => ['source', 'calories', 'carbs', 'fat', 'protein'].includes(k))).toBe(true);
		const json = JSON.stringify(view);
		expect(json).not.toContain('Segredo da casa');
		expect(json).not.toContain('cookHistory');
		expect(json).not.toContain('2026-11-10');
		// No link into the app: a wikilink is plain text, and no image is below /images/.
		expect(JSON.stringify(full)).toContain('/recipes/');
		expect(json).not.toContain('/recipes/');
		expect(json).not.toContain('dd-wikilink');
		expect(json).not.toContain('"/images/');
		expect(json).toContain('arroz doce'); // the wikilink's label stays as text
	});

	it('serves only the images of the shared recipe, below the token', async () => {
		const arroz = app.shares.create(ARROZ, '7d', null);
		const lemon = app.shares.create(LEMON, '7d', null);
		const arrozView = app.shares.sharedView(arroz.token)!;
		expect(arrozView.image).toBe(`/s/${arroz.token}/images/arroz-de-tomate.svg`);
		expect(JSON.stringify(app.shares.sharedView(lemon.token))).toContain(`/s/${lemon.token}/images/lemon-cake.svg`);

		expect(app.shares.sharedImage(arroz.token, 'arroz-de-tomate.svg')).toBe(true);
		expect(app.shares.sharedImage(lemon.token, 'lemon-cake.svg')).toBe(true);
		// Another recipe's image, a file that no note shows, and a traversal.
		expect(app.shares.sharedImage(arroz.token, 'lemon-cake.svg')).toBe(false);
		expect(app.shares.sharedImage(lemon.token, 'arroz-de-tomate.svg')).toBe(false);
		expect(app.shares.sharedImage(arroz.token, 'Sobremesas/arroz-doce.svg')).toBe(false);
		expect(app.shares.sharedImage(arroz.token, '../images/arroz-de-tomate.svg')).toBe(false);
		expect(app.shares.sharedImage(arroz.token, '')).toBe(false);
		// The allowed path is one that the image route can serve.
		const response = await serveImage(app.config, 'arroz-de-tomate.svg', new Request('http://x/'));
		expect(response.status).toBe(200);
	});

	it('follows a change to the note', async () => {
		const link = app.shares.create(SOPA, '7d', null);
		const before = app.shares.sharedView(link.token)!;
		expect(app.shares.sharedView(link.token)).toBe(before); // cached per index generation
		expect(JSON.stringify(before)).not.toContain('Uma nota nova');
		const data = await app.editor.load(SOPA);
		await app.editor.apply(SOPA, { op: 'markdown', base: data.base, text: `${data.markdown}\n## Dicas\n\nUma nota nova.\n`, renameTo: null });
		expect(JSON.stringify(app.shares.sharedView(link.token))).toContain('Uma nota nova');
	});
});

describe('ShareStore: renames', () => {
	it('follows a rename in Dishdown', async () => {
		const link = app.shares.create(SOPA, '7d', null);
		await app.editor.apply(SOPA, { op: 'save', sections: [], fields: {}, renameTo: 'Sopa da avó' });
		expect(app.shares.resolve(link.token)?.slug).toBe('sopa-da-avo');
		expect(app.shares.all()).toMatchObject([{ recipeSlug: 'sopa-da-avo', recipeTitle: 'Sopa da avó' }]);
		expect(app.shares.sharedView(link.token)!.title).toBe('Sopa da avó');
	});

	it('follows a rename outside Dishdown', async () => {
		const link = app.shares.create(SOPA, '7d', null);
		await app.index.sync(); // the relinker saves the hash of the shared note
		await rename(join(dir, 'recipes', 'Sopa de legumes.md'), join(dir, 'recipes', 'Sopa de inverno.md'));
		await app.index.sync();
		expect(app.shares.resolve(link.token)?.title).toBe('Sopa de inverno');
		expect(app.shares.all()).toMatchObject([{ recipeTitle: 'Sopa de inverno' }]);
	});
});

describe('share types', () => {
	it('checks a ShareOp', () => {
		// A create without a kind is a recipe link, as before #140.
		expect(parseShareOp({ op: 'create', slug: 'sopa', expiry: '7d' })).toEqual({ op: 'create', kind: 'recipe', slug: 'sopa', expiry: '7d', label: null });
		expect(parseShareOp({ op: 'create', kind: 'list', shop: ' Mercado ', expiry: '1d', label: ' Rui ' })).toEqual({
			op: 'create',
			kind: 'list',
			shop: 'Mercado',
			expiry: '1d',
			label: 'Rui'
		});
		expect(parseShareOp({ op: 'create', kind: 'list', expiry: '1d', label: '' })).toEqual({ op: 'create', kind: 'list', shop: null, expiry: '1d', label: null });
		expect(parseShareOp({ op: 'create', kind: 'plan', expiry: 'never' })).toEqual({ op: 'create', kind: 'plan', expiry: 'never', label: null });
		for (const bad of [
			{ op: 'create', kind: 'pantry', expiry: '7d' },
			{ op: 'create', kind: 'list', shop: '', expiry: '7d' },
			{ op: 'create', kind: 'plan', expiry: '7d', label: 'a\nb' },
			{ op: 'create', kind: 'plan', expiry: '7d', label: 'x'.repeat(61) }
		]) {
			expect(typeof parseShareOp(bad), JSON.stringify(bad)).toBe('string');
		}
		expect(parseShareOp({ op: 'revoke', token: 'a'.repeat(22) })).toEqual({ op: 'revoke', token: 'a'.repeat(22) });
		for (const bad of [null, 'x', {}, { op: 'create', slug: '', expiry: '7d' }, { op: 'create', slug: 'a', expiry: '2d' }, { op: 'create', slug: 'a' }, { op: 'revoke', token: 'short' }, { op: 'revoke', token: 5 }, { op: 'delete' }]) {
			expect(typeof parseShareOp(bad)).toBe('string');
		}
	});

	it('names the public paths', () => {
		expect(isSharePath('/s/abc')).toBe(true);
		expect(isSharePath('/s/abc/images/a.jpg')).toBe(true);
		expect(isSharePath('/s/abc/__data.json')).toBe(true);
		for (const path of ['/', '/s', '/settings', '/search/s/', '/recipes/s/', '/api/shares']) expect(isSharePath(path)).toBe(false);
	});
});

describe('list and plan links (#140)', () => {
	const ARROZ_IMAGE = 'arroz-de-tomate.svg';

	function mealType(): number {
		return app.plan.mealTypes()[0]!.id;
	}

	it('migration 15 keeps the recipe links and lets a list or plan link have no recipe', () => {
		const db = new DatabaseSync(':memory:');
		try {
			migrate(db, 14);
			db.prepare(
				`INSERT INTO share_link (token, recipe_path, recipe_title, created_at, created_by, expires_at) VALUES ('${'a'.repeat(22)}', 'Sopa.md', 'Sopa', '2026-11-01', 'ana', NULL)`
			).run();
			migrate(db);
			expect(db.prepare('SELECT token, kind, recipe_path, shop, label, created_by FROM share_link').all()).toEqual([
				{ token: 'a'.repeat(22), kind: 'recipe', recipe_path: 'Sopa.md', shop: null, label: null, created_by: 'ana' }
			]);
			const insert = db.prepare('INSERT INTO share_link (token, kind, recipe_path, recipe_title, shop, created_at) VALUES (?, ?, ?, ?, ?, ?)');
			insert.run('b'.repeat(22), 'list', null, null, 'Mercado', '2026-11-02');
			// A recipe link needs its recipe; a plan link has no shop.
			expect(() => insert.run('c'.repeat(22), 'recipe', null, null, null, '2026-11-02')).toThrow();
			expect(() => insert.run('d'.repeat(22), 'plan', null, null, 'Mercado', '2026-11-02')).toThrow();
			expect(() => insert.run('e'.repeat(22), 'list', 'Sopa.md', 'Sopa', null, '2026-11-02')).toThrow();
		} finally {
			db.close();
		}
	});

	it('creates list and plan links with a label and a shop, with a limit per kind', () => {
		const list = app.shares.apply({ op: 'create', kind: 'list', shop: 'Mercado', expiry: '7d', label: 'Rui' }, 'ana')!;
		expect(list).toMatchObject({ kind: 'list', shop: 'Mercado', label: 'Rui', recipeTitle: null, recipeSlug: null, createdBy: 'ana' });
		const plan = app.shares.apply({ op: 'create', kind: 'plan', expiry: 'never', label: null }, null)!;
		expect(plan).toMatchObject({ kind: 'plan', shop: null, label: null, expiresAt: null });
		expect(app.shares.link(list.token)).toEqual({ token: list.token, kind: 'list', shop: 'Mercado', label: 'Rui' });
		// Neither one opens a recipe.
		expect(app.shares.resolve(list.token)).toBeNull();
		expect(app.shares.sharedView(plan.token)).toBeNull();
		for (let i = 1; i < MAX_SHARES_PER_KIND; i++) app.shares.createOther('plan', null, '7d', null);
		expect(throwsShare(() => app.shares.createOther('plan', null, '7d', null))).toMatchObject({ code: 'tooManyShares', status: 409 });
		expect(app.shares.createOther('list', null, '7d', null).kind).toBe('list'); // the limit is per kind
	});

	it('a list link shows what to buy, without who checked it, and only its shop', async () => {
		await applyListOp(app, { op: 'add', text: 'bacalhau' }, null);
		await applyListOp(app, { op: 'add', text: '2 kg arroz' }, null);
		await applyListOp(app, { op: 'add', text: 'sal' }, null);
		const key = (name: string) => app.grocery.list().items.find((i) => i.name === name)!.key;
		app.grocery.apply({ op: 'check', key: key('bacalhau'), checked: true }, 'ana@example.com');
		await writeFile(join(dir, 'pantry.md'), '# Despensa\n\n- Sal\n- *500 g* arroz\n');
		await app.pantry.reload();
		await writeFile(join(dir, 'aisles.md'), '---\nshops: [Super, Mercado]\n---\n# Corredores\n\n## Peixaria @Mercado\n- bacalhau\n');
		await app.aisles.reload();

		const all = sharedListData(app, app.shares.link(app.shares.createOther('list', null, '7d', null).token)!);
		expect(all.items.map((i) => [i.name, i.quantity, i.checked])).toEqual(
			expect.arrayContaining([
				['bacalhau', null, true],
				['arroz', 1.5, false]
			])
		);
		// Salt is covered by the pantry: nothing to buy.
		expect(all.items.map((i) => i.name)).not.toContain('sal');
		expect(JSON.stringify(all)).not.toContain('ana@example.com');
		expect(JSON.stringify(all)).not.toContain('sources');

		const mercado = sharedListData(app, app.shares.link(app.shares.createOther('list', 'Mercado', '7d', null).token)!);
		expect(mercado.items.map((i) => i.name)).toEqual(['bacalhau']);
		expect(mercado.aisles).toEqual(['Peixaria']);
	});

	it('a list link checks off only the items it shows, as its label', async () => {
		await applyListOp(app, { op: 'add', text: 'bacalhau' }, null);
		await applyListOp(app, { op: 'add', text: 'cebola' }, null);
		await writeFile(join(dir, 'aisles.md'), '---\nshops: [Super, Mercado]\n---\n# Corredores\n\n## Peixaria @Mercado\n- bacalhau\n');
		await app.aisles.reload();
		const key = (name: string) => app.grocery.list().items.find((i) => i.name === name)!.key;
		const labelled = app.shares.link(app.shares.createOther('list', 'Mercado', '7d', null, 'Rui').token)!;
		const after = sharedCheck(app, labelled, key('bacalhau'), true);
		expect(after.items).toEqual([expect.objectContaining({ name: 'bacalhau', checked: true })]);
		expect(app.grocery.list().items.find((i) => i.name === 'bacalhau')).toMatchObject({ checked: true, checkedBy: 'Rui' });
		expect(statusOf(() => sharedCheck(app, labelled, key('cebola'), true))).toBe(404);
		expect(app.grocery.list().items.find((i) => i.name === 'cebola')!.checked).toBe(false);
		const plain = app.shares.link(app.shares.createOther('list', null, '7d', null).token)!;
		sharedCheck(app, plain, key('cebola'), true);
		expect(app.grocery.list().items.find((i) => i.name === 'cebola')!.checkedBy).toBe(SHARE_DEFAULT_USER);
	});

	it('requireShare answers 404 for another kind, a revoked link and a feature that is off', () => {
		const list = app.shares.createOther('list', null, '7d', null);
		const plan = app.shares.createOther('plan', null, '7d', null);
		expect(requireShare(app, list.token, ['list']).kind).toBe('list');
		expect(statusOf(() => requireShare(app, list.token, ['plan']))).toBe(404);
		app.features.set('list', false);
		expect(statusOf(() => requireShare(app, list.token, ['list']))).toBe(404);
		expect(requireShare(app, plan.token, ['plan']).kind).toBe('plan');
		app.features.set('list', true);
		app.features.set('share', false);
		expect(statusOf(() => requireShare(app, plan.token, ['plan']))).toBe(404);
		app.features.set('share', true);
		app.shares.revoke(list.token);
		expect(statusOf(() => requireShare(app, list.token, ['list']))).toBe(404);
	});

	it('a plan link shows this week and opens only the recipes of its meals', () => {
		const today = todayPlanDate(clock);
		const nextWeek = addDays(today, 7);
		app.plan.apply({ op: 'addEntry', date: today, mealTypeId: mealType(), slug: ARROZ, label: null, scale: 1 }, null);
		app.plan.apply({ op: 'addEntry', date: today, mealTypeId: mealType(), slug: null, label: 'Pizza fora', scale: 1 }, null);
		app.plan.apply({ op: 'addEntry', date: nextWeek, mealTypeId: mealType(), slug: LEMON, label: null, scale: 1 }, null);
		const link = app.shares.createOther('plan', null, '7d', null);
		const data = sharedPlanData(app, app.shares.link(link.token)!, clock);
		expect(data.from <= today && today <= data.to).toBe(true);
		const meals = data.days.find((d) => d.date === today)!.meals;
		expect(meals.map((m) => m.title)).toEqual(['Arroz de tomate com ovo', 'Pizza fora']);
		expect(meals[1]!.recipeId).toBeNull();
		const id = meals[0]!.recipeId!;
		expect(id).toBe(planRecipeId(link.token, app.index.bySlug(ARROZ)!.path));
		// No path or slug of the household reaches the page.
		expect(JSON.stringify(data)).not.toContain('.md');
		expect(JSON.stringify(data)).not.toContain(ARROZ);

		const view = app.shares.sharedPlanRecipe(link.token, id)!;
		expect(view).toMatchObject({ title: 'Arroz de tomate com ovo', path: '', history: [] });
		expect(view.image).toBe(`/s/${link.token}/images/${ARROZ_IMAGE}`);
		expect(app.shares.sharedImage(link.token, ARROZ_IMAGE)).toBe(true);
		// Next week's recipe is not granted, by id or by image; nor under another link.
		const lemonId = planRecipeId(link.token, app.index.bySlug(LEMON)!.path);
		expect(app.shares.sharedPlanRecipe(link.token, lemonId)).toBeNull();
		expect(app.shares.sharedImage(link.token, 'lemon-cake.svg')).toBe(false);
		const other = app.shares.createOther('plan', null, '7d', null);
		expect(app.shares.sharedPlanRecipe(other.token, id)).toBeNull();
		const recipeLink = app.shares.create(ARROZ, '7d', null);
		expect(app.shares.sharedPlanRecipe(recipeLink.token, planRecipeId(recipeLink.token, app.index.bySlug(ARROZ)!.path))).toBeNull();
		// A revoked plan link grants nothing.
		app.shares.revoke(link.token);
		expect(app.shares.sharedPlanRecipe(link.token, id)).toBeNull();
		expect(app.shares.sharedImage(link.token, ARROZ_IMAGE)).toBe(false);
	});
});

function statusOf(fn: () => unknown): number {
	try {
		fn();
	} catch (e) {
		if (isHttpError(e)) return e.status;
		throw e;
	}
	return 200;
}
