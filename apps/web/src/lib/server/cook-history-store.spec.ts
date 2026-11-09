import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { splitFrontmatter } from '@dishdown/core';
import { parseHistoryOp } from '#lib/history-types.ts';
import { startApp, type AppState } from './app-state.ts';
import { HistoryOpError } from './cook-history-store.ts';
import { recipePageView } from './recipe-view.ts';
import { capturingLogger, EXAMPLES_DATA_DIR } from './test-helpers.ts';

// Writes go to a temp copy of examples/data, never to examples/ itself.
let dir: string;
let app: AppState;
const SOPA = 'sopa-de-legumes'; // CRLF on disk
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
