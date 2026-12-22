import { mkdtemp, mkdir, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startApp, type AppState } from './app-state.ts';
import { recipePageView } from './recipe-view.ts';
import { capturingLogger, type CapturingLogger } from './test-helpers.ts';

const RECIPE = (step: string) => `---\ntags: [Food]\n---\n# X\n\n---\n\n- *2* ovos\n\n---\n\n1. ${step}\n`;

let dir: string;
let recipes: string;
let app: AppState | null = null;
let log: CapturingLogger;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), 'dishdown-watch-'));
	recipes = join(dir, 'recipes');
	await mkdir(recipes);
	await mkdir(join(dir, 'images'));
	log = capturingLogger();
});

afterEach(async () => {
	// Close the watcher before removing the folder: on Windows an open watch
	// handle makes rm fail with EPERM.
	app?.close();
	app = null;
	await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

async function start(watch: boolean): Promise<AppState> {
	app = await startApp({ env: { DISHDOWN_DATA_DIR: dir, DISHDOWN_LOCALE: 'pt-PT' }, watch, log, database: ':memory:' });
	return app;
}

/** Moves the mtime so a rewrite within the same millisecond still counts as a change. */
async function touch(path: string, seconds: number): Promise<void> {
	const t = new Date(Date.now() + seconds * 1000);
	await utimes(path, t, t);
}

describe('sync (deterministic, no fs.watch)', () => {
	it('adds, changes, renames and deletes, reparsing only what changed', async () => {
		await writeFile(join(recipes, 'Ovos.md'), RECIPE('Coza 10 minutos.'));
		const { index } = await start(false);
		expect(index.size).toBe(1);
		const generation = index.generation;

		// Nothing changed: nothing reparsed, generation unchanged.
		expect(await index.sync()).toMatchObject({ added: [], changed: [], removed: [] });
		expect(index.generation).toBe(generation);

		await writeFile(join(recipes, 'Pão.md'), RECIPE('Asse 25-30 minutos.'));
		expect((await index.sync()).added).toEqual(['Pão.md']);
		expect(index.bySlug('pao')?.title).toBe('Pão');

		await writeFile(join(recipes, 'Ovos.md'), RECIPE('Coza 12 minutos.'));
		await touch(join(recipes, 'Ovos.md'), 5);
		const changed = await index.sync();
		expect(changed.changed).toEqual(['Ovos.md']);
		expect(changed.added).toEqual([]);
		expect(recipePageView(index, 'ovos', 'pt-PT')!.instructionGroups[0]!.steps[0]!.html).toContain('12 minutos');

		await mkdir(join(recipes, 'Pequeno almoço'));
		await rename(join(recipes, 'Ovos.md'), join(recipes, 'Pequeno almoço', 'Ovos mexidos.md'));
		const renamed = await index.sync();
		expect(renamed.removed).toEqual(['Ovos.md']);
		expect(renamed.added).toEqual(['Pequeno almoço/Ovos mexidos.md']);
		expect(index.bySlug('ovos')).toBeUndefined();
		expect(index.bySlug('pequeno-almoco-ovos-mexidos')).toBeDefined();

		await rm(join(recipes, 'Pão.md'));
		expect((await index.sync()).removed).toEqual(['Pão.md']);
		expect(index.size).toBe(1);
	});

	it('logs a file that fails and keeps the rest of the index', async () => {
		await writeFile(join(recipes, 'Bom.md'), RECIPE('Coza 10 minutos.'));
		// Invalid YAML is a warning, not a failure: the recipe stays with empty frontmatter.
		await writeFile(join(recipes, 'YAML partido.md'), '---\ntags: [Food\n---\n# Y\n');
		const { index } = await start(false);
		expect(index.size).toBe(2);
		expect(index.bySlug('yaml-partido')!.warnings[0]).toMatchObject({ code: 'frontmatterUnreadable', message: expect.stringMatching(/not valid YAML/) });
		expect(log.messages.some((m) => m.startsWith('warn: YAML partido.md'))).toBe(true);
	});

	it('keeps the previous version when a reread throws', async () => {
		await writeFile(join(recipes, 'Bom.md'), RECIPE('Coza 10 minutos.'));
		const { index } = await start(false);
		const store = (index as unknown as { store: { read(p: string): Promise<string> } }).store;
		const read = vi.spyOn(store, 'read').mockRejectedValueOnce(new Error('disk on fire'));
		await writeFile(join(recipes, 'Bom.md'), RECIPE('Coza 11 minutos.'));
		await touch(join(recipes, 'Bom.md'), 5);
		const result = await index.sync();
		expect(result.failed).toEqual(['Bom.md']);
		expect(index.size).toBe(1);
		expect(recipePageView(index, 'bom', 'pt-PT')!.instructionGroups[0]!.steps[0]!.html).toContain('10 minutos');
		expect(log.messages.some((m) => m.includes('disk on fire'))).toBe(true);
		read.mockRestore();
	});

	it('reads an unreadable note again on the next sync, with the same mtime and size, and logs it once', async () => {
		await writeFile(join(recipes, 'Bom.md'), RECIPE('Coza 10 minutos.'));
		const { index } = await start(false);
		const store = (index as unknown as { store: { read(p: string): Promise<string> } }).store;
		const denied = Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
		const read = vi.spyOn(store, 'read').mockRejectedValueOnce(denied).mockRejectedValueOnce(denied);
		await writeFile(join(recipes, 'Novo.md'), RECIPE('Asse 20 minutos.'));
		expect((await index.sync()).failed).toEqual(['Novo.md']);
		expect((await index.sync()).failed).toEqual(['Novo.md']);
		expect(log.messages.filter((m) => m.includes('Novo.md'))).toHaveLength(1);
		// The permission was fixed: that changes neither the mtime nor the size.
		expect((await index.sync()).added).toEqual(['Novo.md']);
		expect(index.bySlug('novo')?.title).toBe('Novo');
		read.mockRestore();
	});

	it('indexes a new note completely when the image scan fails, logs it once, and scans again', async () => {
		const { index } = await start(false);
		const denied = Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
		const scan = vi.spyOn(index.attachments!, 'scan').mockRejectedValueOnce(denied).mockRejectedValueOnce(denied);
		const synced = vi.fn();
		index.onSynced(synced);
		await writeFile(join(recipes, 'Novo.md'), RECIPE('Asse 20 minutos.'));
		await writeFile(join(dir, 'images', 'novo.png'), 'img');
		expect((await index.sync()).added).toEqual(['Novo.md']);
		expect(index.bySlug('novo')?.title).toBe('Novo');
		expect(synced).toHaveBeenCalledTimes(1);
		await index.sync();
		expect(log.messages.filter((m) => m.includes('Could not list the images'))).toHaveLength(1);
		expect((await index.sync()).attachmentsChanged).toBe(true);
		scan.mockRestore();
	});

	it('gives an empty index and a warning when the recipes folder is missing', async () => {
		await rm(recipes, { recursive: true });
		const { index } = await start(false);
		expect(index.size).toBe(0);
		expect(log.messages.some((m) => m.startsWith('warn: No recipes folder'))).toBe(true);
	});

	it('updates a wikilink once the target recipe is added later', async () => {
		await writeFile(join(recipes, 'A.md'), RECIPE('Sirva com [[B]].'));
		const { index } = await start(false);
		expect(recipePageView(index, 'a', 'pt-PT')!.instructionGroups[0]!.steps[0]!.html).not.toContain('<a ');
		await writeFile(join(recipes, 'B.md'), RECIPE('Nada.'));
		await index.sync();
		expect(recipePageView(index, 'a', 'pt-PT')!.instructionGroups[0]!.steps[0]!.html).toContain('<a href="/recipes/b"');
	});
});

describe('the fs.watch watcher', () => {
	it('picks up an add, a change and a delete, including a CRLF file', async () => {
		await writeFile(join(recipes, 'Ovos.md'), RECIPE('Coza 10 minutos.'));
		const { index } = await start(true);
		expect(index.size).toBe(1);

		await writeFile(join(recipes, 'Sopa CRLF.md'), RECIPE('Coza 20 minutos.').replace(/\n/g, '\r\n'));
		await vi.waitFor(() => expect(index.bySlug('sopa-crlf')).toBeDefined(), { timeout: 5000, interval: 50 });
		const sopa = recipePageView(index, 'sopa-crlf', 'pt-PT')!;
		expect(sopa.instructionGroups[0]!.steps[0]!.html).toContain('data-max-seconds="1200"');
		expect(JSON.stringify(sopa)).not.toContain('\\r');

		await writeFile(join(recipes, 'Ovos.md'), RECIPE('Coza 13 minutos.'));
		await touch(join(recipes, 'Ovos.md'), 5);
		await vi.waitFor(
			() => expect(recipePageView(index, 'ovos', 'pt-PT')!.instructionGroups[0]!.steps[0]!.html).toContain('13 minutos'),
			{ timeout: 5000, interval: 50 }
		);

		await rm(join(recipes, 'Ovos.md'));
		await vi.waitFor(() => expect(index.bySlug('ovos')).toBeUndefined(), { timeout: 5000, interval: 50 });
		expect(index.size).toBe(1);
	});

	it('picks up a new image for a hero reference that did not resolve before', async () => {
		await writeFile(join(recipes, 'Bolo.md'), `---\nimage: bolo.png\n---\n# Bolo\n`);
		const { index } = await start(true);
		expect(index.bySlug('bolo')!.heroValue).toBe('bolo.png');
		expect(index.attachments!.resolveUrl('bolo.png', 'Bolo.md')).toBeNull();
		await writeFile(join(dir, 'images', 'bolo.png'), new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
		await vi.waitFor(() => expect(index.attachments!.resolveUrl('bolo.png', 'Bolo.md')).toBe('/images/bolo.png'), {
			timeout: 5000,
			interval: 50
		});
	});

	// #213: an empty data folder at the start, and a folder that is removed and made again.
	it('watches recipes/ and images/ that are made after the start, and made again', async () => {
		await rm(recipes, { recursive: true });
		await rm(join(dir, 'images'), { recursive: true });
		const { index } = await start(true);
		const until = (check: () => void) => vi.waitFor(check, { timeout: 5000, interval: 50 });
		const settle = () => new Promise((r) => setTimeout(r, 400));

		await mkdir(recipes);
		await writeFile(join(recipes, 'Bolo.md'), `---\nimage: bolo.png\n---\n# Bolo\n`);
		await until(() => expect(index.bySlug('bolo')).toBeDefined());
		await settle();
		// Below a subfolder: only a recursive watch on recipes/ itself sees this.
		await mkdir(join(recipes, 'Sopas'));
		await settle();
		await writeFile(join(recipes, 'Sopas', 'Caldo.md'), RECIPE('Coza 20 minutos.'));
		await until(() => expect(index.byFilePath('Sopas/Caldo.md')).toBeDefined());

		await mkdir(join(dir, 'images'));
		await settle();
		await writeFile(join(dir, 'images', 'bolo.png'), 'img');
		await until(() => expect(index.attachments!.resolveUrl('bolo.png', 'Bolo.md')).toBe('/images/bolo.png'));

		await rm(recipes, { recursive: true, maxRetries: 5, retryDelay: 100 });
		await until(() => expect(index.size).toBe(0));
		await settle();
		await mkdir(join(recipes, 'Sopas'), { recursive: true });
		await settle();
		await writeFile(join(recipes, 'Sopas', 'Canja.md'), RECIPE('Coza 30 minutos.'));
		await until(() => expect(index.byFilePath('Sopas/Canja.md')).toBeDefined());
	}, 30_000);
});
