import { appendFile, copyFile, cp, mkdtemp, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ingredientKey } from '@dishdown/core';
import { startApp, type AppState } from './app-state.ts';
import { capturingLogger, EXAMPLES_DATA_DIR, type CapturingLogger } from './test-helpers.ts';

// Writes go to a temp copy of examples/pt-PT, never to examples/ itself.
let dir: string;
let app: AppState;
let log: CapturingLogger;
const MON = '2026-11-09';
const CEBOLA = ingredientKey('cebola', '');
const file = (name: string) => join(dir, 'recipes', name);

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), 'dd-relink-'));
	await cp(EXAMPLES_DATA_DIR, dir, { recursive: true, filter: (src) => !src.endsWith('.db') });
	log = capturingLogger();
	app = await startApp({ env: { DISHDOWN_DATA_DIR: dir, DISHDOWN_LOCALE: 'pt-PT' }, watch: false, log, database: ':memory:' });
	const jantar = app.plan.mealTypes()[1]!.id;
	app.plan.apply({ op: 'addEntry', date: MON, mealTypeId: jantar, slug: 'sopa-de-legumes', label: null, scale: 1 }, null);
	app.plan.apply({ op: 'addToList', from: MON, to: MON }, null);
	app.grocery.apply({ op: 'check', key: CEBOLA, checked: true }, null);
});

afterEach(async () => {
	app.close();
	await rm(dir, { recursive: true, force: true });
});

function sopaEntry() {
	return app.plan.week(MON).days[0]!.entries[0]!;
}

function cebolaSources(): string[] {
	return app.grocery.list().items.find((i) => i.key === CEBOLA)?.sources.map((s) => s.path ?? '') ?? [];
}

describe('RecipeRelinker', () => {
	it('follows a rename outside Dishdown, with the plan, the list and its check-offs', async () => {
		await rename(file('Sopa de legumes.md'), file('Sopa da avó.md'));
		await app.index.sync();
		const entry = sopaEntry();
		expect(entry.recipe?.path).toBe('Sopa da avó.md');
		expect(entry.recipe?.slug).toBe('sopa-da-avo');
		expect(entry.onList).toBe(true);
		expect(cebolaSources()).toEqual(['Sopa da avó.md']);
		expect(app.grocery.list().items.find((i) => i.key === CEBOLA)?.checked).toBe(true);
		expect(log.messages).toContain('info: Followed a rename outside Dishdown: Sopa de legumes.md -> Sopa da avó.md.');
		// The scale can change again: the rows are computed from the note.
		app.plan.apply({ op: 'setScale', id: entry.id, scale: 2 }, null);
		expect(app.grocery.list().items.find((i) => i.key === CEBOLA)?.quantity).toBe(2);
	});

	it('follows a move that two syncs see apart, as from a sync tool', async () => {
		await rename(file('Sopa de legumes.md'), join(dir, 'away.md'));
		await app.index.sync();
		expect(sopaEntry().recipe?.slug).toBeNull();
		await rename(join(dir, 'away.md'), file('Sopa nova.md'));
		await app.index.sync();
		expect(sopaEntry().recipe?.path).toBe('Sopa nova.md');
	});

	it('notifies the list and plan pages when a sync changes a note they refer to (#173)', async () => {
		const revisions: number[] = [];
		app.grocery.subscribe((r) => revisions.push(r));
		// A note that nothing refers to: no notice.
		await appendFile(file('Arroz de tomate com ovo.md'), '\r\nMais uma nota.\r\n');
		await app.index.sync();
		expect(revisions).toHaveLength(0);
		// The planned note, changed in place (a new title, for example): one notice.
		await appendFile(file('Sopa de legumes.md'), '\r\nMais uma nota.\r\n');
		await app.index.sync();
		expect(revisions).toHaveLength(1);
		// The planned note, removed: one notice.
		await rename(file('Sopa de legumes.md'), join(dir, 'away.md'));
		await app.index.sync();
		expect(revisions).toHaveLength(2);
		// Back under its old name: the sync adds a note that is referred to.
		await rename(join(dir, 'away.md'), file('Sopa de legumes.md'));
		await app.index.sync();
		expect(revisions).toHaveLength(3);
	});

	it('does not follow a note that was also edited, or one with a copy', async () => {
		await rename(file('Sopa de legumes.md'), file('Sopa 1.md'));
		await copyFile(file('Sopa 1.md'), file('Sopa 2.md'));
		await app.index.sync();
		expect(sopaEntry().recipe?.slug).toBeNull();

		await rm(file('Sopa 2.md'));
		await appendFile(file('Sopa 1.md'), '\r\nMais uma nota.\r\n');
		await app.index.sync();
		expect(sopaEntry().recipe?.slug).toBeNull();
		expect(sopaEntry().recipe?.path).toBe('Sopa de legumes.md');
	});
});
