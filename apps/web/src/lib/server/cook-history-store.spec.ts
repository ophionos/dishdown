import { cp, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { splitFrontmatter } from '@dishdown/core';
import { parseHistoryOp } from '#lib/history-types.ts';
import { startApp, type AppState } from './app-state.ts';
import { HistoryOpError } from './cook-history-store.ts';
import { recipePageView } from './recipe-view.ts';
import { capturingLogger, EXAMPLES_DATA_DIR } from './test-helpers.ts';

// Writes go to a temp copy of examples/pt-PT, never to examples/ itself.
let dir: string;
let app: AppState;
const SOPA = 'sopa-de-legumes'; // CRLF on disk
const ARROZ = 'arroz-de-tomate-com-ovo';
const SOPA_FILE = () => join(dir, 'recipes', 'Sopa de legumes.md');
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), 'dd-history-'));
	await cp(EXAMPLES_DATA_DIR, dir, { recursive: true, filter: (src) => !src.endsWith('.db') });
	app = await startApp({
		env: { DISHDOWN_DATA_DIR: dir, DISHDOWN_LOCALE: 'pt-PT' },
		watch: false,
		log: capturingLogger(),
		database: ':memory:'
	});
});

afterEach(async () => {
	app.close();
	await rm(dir, { recursive: true, force: true });
});

const view = () => recipePageView(app.index, SOPA, 'pt-PT')!;

describe('CookHistoryStore', () => {
	it('adds an entry: the frontmatter changes, the body and the line endings do not', async () => {
		const before = await readFile(SOPA_FILE(), 'utf8');
		const history = await app.history.apply(SOPA, { op: 'add', date: '2026-11-09', note: 'Boa!', photo: null }, null);
		expect(history).toMatchObject([{ date: '2026-11-09', note: 'Boa!', photo: null, photoUrl: null, by: null }]);
		const after = await readFile(SOPA_FILE(), 'utf8');
		expect(splitFrontmatter(after).body).toBe(splitFrontmatter(before).body);
		expect(/[^\r]\n/.test(after)).toBe(false); // still CRLF throughout
		expect(after).toContain('lastMade: 2026-11-09\r\ncookedCount: 1\r\n');
		// The index answers at once, without the watcher.
		expect(view().history).toHaveLength(1);
		expect(view().meta).toMatchObject({ cookedCount: 1, lastMade: '2026-11-09' });
	});

	it('edits and deletes by id; removing the last entry gives back the original file', async () => {
		const original = await readFile(SOPA_FILE(), 'utf8');
		const [first] = await app.history.apply(SOPA, { op: 'add', date: '2026-11-01', note: '', photo: null }, 'ana');
		expect(first!.by).toBe('ana');
		await app.history.apply(SOPA, { op: 'add', date: '2026-11-05', note: 'b', photo: null }, null);
		const edited = await app.history.apply(SOPA, { op: 'edit', id: first!.id, date: '2026-11-07', note: 'moved' }, null);
		expect(edited.map((e) => [e.date, e.note])).toEqual([
			['2026-11-07', 'moved'],
			['2026-11-05', 'b']
		]);
		for (const e of edited) await app.history.apply(SOPA, { op: 'delete', id: e.id }, null);
		expect(await readFile(SOPA_FILE(), 'utf8')).toBe(original);
		expect(view().meta.cookedCount).toBe(0);
	});

	it('keeps every entry when several adds arrive at once', async () => {
		await Promise.all(
			[1, 2, 3, 4, 5].map((d) => app.history.apply(SOPA, { op: 'add', date: `2026-11-0${d}`, note: '', photo: null }, null))
		);
		expect(view().history.map((e) => e.date)).toEqual(['2026-11-05', '2026-11-04', '2026-11-03', '2026-11-02', '2026-11-01']);
	});

	it('saves a photo with a server-made name and links it to an entry', async () => {
		const { path, url } = await app.history.savePhoto(JPEG, 'image/jpeg');
		expect(path).toMatch(/^images\/cooked\/[a-z0-9-]+\.jpg$/);
		expect(url).toBe(`/${path}`);
		const [entry] = await app.history.apply(SOPA, { op: 'add', date: '2026-11-09', note: '', photo: path }, null);
		expect(entry).toMatchObject({ photo: path, photoUrl: `/${path}` });
		const removed = await app.history.apply(SOPA, { op: 'edit', id: entry!.id, date: '2026-11-09', note: '', photo: null }, null);
		expect(removed[0]!.photo).toBeNull();
	});

	it('deletes a photo file when an edit replaces or removes it, or its entry is deleted', async () => {
		const file = (p: string) => join(dir, ...p.split('/'));
		const exists = (p: string) => stat(file(p)).then(() => true, () => false);
		const first = (await app.history.savePhoto(JPEG, 'image/jpeg')).path;
		const second = (await app.history.savePhoto(JPEG, 'image/jpeg')).path;
		const [entry] = await app.history.apply(SOPA, { op: 'add', date: '2026-11-09', note: '', photo: first }, null);
		// Replace: the first file goes.
		await app.history.apply(SOPA, { op: 'edit', id: entry!.id, date: '2026-11-09', note: '', photo: second }, null);
		expect(await exists(first)).toBe(false);
		expect(await exists(second)).toBe(true);
		// An edit that does not name the photo keeps it.
		await app.history.apply(SOPA, { op: 'edit', id: entry!.id, date: '2026-11-08', note: 'x' }, null);
		expect(await exists(second)).toBe(true);
		// Delete the entry: the second file goes too.
		await app.history.apply(SOPA, { op: 'delete', id: entry!.id }, null);
		expect(await exists(second)).toBe(false);
	});

	it('keeps a photo file that another note still refers to', async () => {
		const shared = (await app.history.savePhoto(JPEG, 'image/jpeg')).path;
		const [a] = await app.history.apply(SOPA, { op: 'add', date: '2026-11-09', note: '', photo: shared }, null);
		await app.history.apply(ARROZ, { op: 'add', date: '2026-11-09', note: '', photo: shared }, null);
		await app.history.apply(SOPA, { op: 'delete', id: a!.id }, null);
		expect(await stat(join(dir, ...shared.split('/'))).then(() => true, () => false)).toBe(true);
	});

	it('hides the plugin body section "## Cook History" only when the frontmatter has history', async () => {
		const text = await readFile(SOPA_FILE(), 'utf8');
		const eol = text.includes('\r\n') ? '\r\n' : '\n';
		const body = `${eol}## Cook History${eol}- **2026-08-01:** Nice!${eol}`;
		await writeFile(SOPA_FILE(), text + body);
		await app.index.sync();
		const headings = () => view().sections.map((s) => s.heading);
		expect(headings()).toContain('Cook History');
		await app.history.apply(SOPA, { op: 'add', date: '2026-11-09', note: '', photo: null }, null);
		expect(headings()).not.toContain('Cook History');
	});

	it('refuses bad photos, missing photos, unknown recipes and unknown entries', async () => {
		const status = (p: Promise<unknown>) => p.then(() => 0, (e: unknown) => (e instanceof HistoryOpError ? e.status : -1));
		expect(await status(app.history.savePhoto(new TextEncoder().encode('<svg/>'), 'image/jpeg'))).toBe(415);
		expect(await status(app.history.savePhoto(JPEG, 'image/png'))).toBe(415);
		expect(await status(app.history.savePhoto(new Uint8Array(600 * 1024).fill(0xff), 'image/jpeg'))).toBe(413);
		expect(await status(app.history.apply(SOPA, { op: 'add', date: '2026-11-09', note: '', photo: 'images/cooked/nope.jpg' }, null))).toBe(400);
		expect(await status(app.history.apply('nope', { op: 'delete', id: 'x' }, null))).toBe(404);
		expect(await status(app.history.apply(SOPA, { op: 'delete', id: 'x' }, null))).toBe(404);
	});
});

describe('parseHistoryOp', () => {
	it('accepts valid ops and keeps "photo" absent on an edit that does not name it', () => {
		expect(parseHistoryOp({ op: 'add', date: '2026-11-09' })).toEqual({ op: 'add', date: '2026-11-09', note: '', photo: null });
		expect(parseHistoryOp({ op: 'edit', id: 'a-1', date: '2026-11-09', note: ' x ' })).toEqual({
			op: 'edit',
			id: 'a-1',
			date: '2026-11-09',
			note: 'x'
		});
		expect(parseHistoryOp({ op: 'delete', id: 'a-1' })).toEqual({ op: 'delete', id: 'a-1' });
	});

	it('rejects bad input with a message', () => {
		expect(parseHistoryOp({ op: 'add', date: '2026-02-30' })).toMatch(/date/);
		expect(parseHistoryOp({ op: 'add', date: '2026-02-01', photo: '../../etc/passwd' })).toMatch(/photo/);
		expect(parseHistoryOp({ op: 'add', date: '2026-02-01', note: 'x'.repeat(2001) })).toMatch(/note/);
		expect(parseHistoryOp({ op: 'edit', id: 'a b', date: '2026-02-01' })).toMatch(/id/);
		expect(parseHistoryOp({ op: 'zap' })).toMatch(/Unknown/);
	});
});

describe('CookHistoryStore: an add sent again', () => {
	it('keeps the client id and adds the entry once', async () => {
		const op = { op: 'add', id: 'mabc123-x1y2', date: '2026-11-09', note: 'Boa!', photo: null } as const;
		const [first] = await app.history.apply(SOPA, op, null);
		expect(first?.id).toBe('mabc123-x1y2');
		const again = await app.history.apply(SOPA, op, null);
		expect(again).toHaveLength(1);
		expect(view().meta).toMatchObject({ cookedCount: 1 });
	});

	it('parses the optional id of an add', () => {
		expect(parseHistoryOp({ op: 'add', id: 'a-1', date: '2026-11-09' })).toEqual({
			op: 'add',
			id: 'a-1',
			date: '2026-11-09',
			note: '',
			photo: null
		});
		expect(parseHistoryOp({ op: 'add', id: 'a b', date: '2026-11-09' })).toMatch(/id/);
	});
});
