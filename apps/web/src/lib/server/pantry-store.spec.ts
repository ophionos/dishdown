import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, ingredientKey, ingredientParserOptions, PantryWriteError } from '@dishdown/core';
import { NoteLocks } from './note-locks.ts';
import { isPantryEvent, PantryStore, watchPantry } from './pantry-store.ts';
import { capturingLogger } from './test-helpers.ts';

let dir: string;
let file: string;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), 'dd-pantry-'));
	file = join(dir, 'pantry.md');
});

afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

function store(locale = 'pt-PT'): PantryStore {
	const options = ingredientParserOptions({ ...DEFAULT_SETTINGS, recipeLocale: locale });
	return new PantryStore(dir, options, locale, new NoteLocks());
}

async function started(text?: string, locale = 'pt-PT'): Promise<PantryStore> {
	if (text !== undefined) await writeFile(file, text);
	const s = store(locale);
	await s.reload();
	return s;
}

const AZEITE = ingredientKey('azeite', 'c. sopa');
const ARROZ = ingredientKey('arroz', 'g');

async function refusal(run: () => Promise<unknown>): Promise<string> {
	try {
		await run();
	} catch (e) {
		if (e instanceof PantryWriteError) return e.code;
		throw e;
	}
	throw new Error('not refused');
}

describe('PantryStore: read', () => {
	it('is empty without pantry.md', async () => {
		const s = await started();
		expect(s.lines()).toEqual([]);
	});

	it('reads the list items and sees an edit made outside the app', async () => {
		const s = await started('# Despensa\n\n- Azeite\n');
		expect(s.lines().map((l) => l.text)).toEqual(['- Azeite']);
		expect(await s.reload()).toBe(false);
		await writeFile(file, '# Despensa\n\n- Azeite\n- *1 kg* arroz\n');
		expect(await s.reload()).toBe(true);
		expect(s.lines().map((l) => l.text)).toEqual(['- Azeite', '- *1 kg* arroz']);
		await rm(file);
		expect(await s.reload()).toBe(true);
		expect(s.lines()).toEqual([]);
	});
});

describe('PantryStore: add', () => {
	it('creates pantry.md with the title of the locale', async () => {
		const s = await started();
		expect(await s.add(AZEITE)).toBe(true);
		expect(await readFile(file, 'utf8')).toBe('# Despensa\n\n- Azeite\n');
		expect(s.lines().map((l) => l.text)).toEqual(['- Azeite']);
		const en = await started(undefined, 'en');
		await rm(file);
		await en.add(ingredientKey('olive oil', 'tbsp'));
		expect(await readFile(file, 'utf8')).toBe('# Pantry\n\n- Olive oil\n');
	});

	it('appends to an LF note', async () => {
		const s = await started('# Despensa\n\n## Congelador\n- *500 g* ervilhas\n');
		await s.add(AZEITE);
		expect(await readFile(file, 'utf8')).toBe('# Despensa\n\n## Congelador\n- *500 g* ervilhas\n- Azeite\n');
	});

	it('appends to a CRLF note and keeps every other byte', async () => {
		const before = '---\r\ntags: [casa]\r\n---\r\n# Despensa  \r\n\r\n- Sal\r\n';
		const s = await started(before);
		await s.add(AZEITE);
		expect(await readFile(file, 'utf8')).toBe(`${before}- Azeite\r\n`);
	});

	it('does nothing when a staple line of that name exists', async () => {
		const before = '# Despensa\n\n- azeite\n';
		const s = await started(before);
		expect(await s.add(AZEITE)).toBe(false);
		expect(await readFile(file, 'utf8')).toBe(before);
	});

	it('adds several staples in one write, once per name, and answers the keys it added', async () => {
		const before = '# Despensa\r\n\r\n- Sal\r\n';
		const s = await started(before);
		const SAL = ingredientKey('sal', '');
		const ARROZ_KG = ingredientKey('arroz', 'kg');
		const added = await s.addMany([SAL, AZEITE, ARROZ, ARROZ_KG]);
		expect(added).toEqual([AZEITE, ARROZ, ARROZ_KG]);
		expect(await readFile(file, 'utf8')).toBe(`${before}- Azeite\r\n- Arroz\r\n`);
		expect((await readdir(dir)).sort()).toEqual(['pantry.md']);
		expect(await s.addMany([SAL, AZEITE])).toEqual([]);
		expect(await s.addMany([])).toEqual([]);
	});

	it('creates pantry.md for several staples', async () => {
		const s = await started();
		expect(await s.addMany([AZEITE, ARROZ])).toEqual([AZEITE, ARROZ]);
		expect(await readFile(file, 'utf8')).toBe('# Despensa\n\n- Azeite\n- Arroz\n');
	});

	it('adds a staple when the only line of that name has an amount', async () => {
		const s = await started('- *1 kg* arroz\n');
		expect(await s.add(ARROZ)).toBe(true);
		expect(await readFile(file, 'utf8')).toBe('- *1 kg* arroz\n- Arroz\n');
	});

	it('reads the file, not the cache, before it writes', async () => {
		const s = await started('- Sal\n');
		await writeFile(file, '- Sal\n- Pimenta\n');
		await s.add(AZEITE);
		expect(await readFile(file, 'utf8')).toBe('- Sal\n- Pimenta\n- Azeite\n');
	});

	it('refuses a note that ends inside a code block, and leaves no temp file', async () => {
		const before = '- Sal\n```\ncode\n';
		const s = await started(before);
		expect(await refusal(() => s.add(AZEITE))).toBe('fenced');
		expect(await readFile(file, 'utf8')).toBe(before);
		expect(await readdir(dir)).toEqual(['pantry.md']);
	});

	it('runs two adds one after the other', async () => {
		const s = await started();
		await Promise.all([s.add(AZEITE), s.add(ARROZ)]);
		expect(await readFile(file, 'utf8')).toBe('# Despensa\n\n- Azeite\n- Arroz\n');
	});
});

describe('PantryStore: remove', () => {
	it('removes the one matching line', async () => {
		const s = await started('# Despensa\r\n\r\n- Azeite\r\n- Sal\r\n');
		expect(await s.remove(AZEITE)).toEqual({ changed: true, choices: null });
		expect(await readFile(file, 'utf8')).toBe('# Despensa\r\n\r\n- Sal\r\n');
		expect(s.lines().map((l) => l.text)).toEqual(['- Sal']);
	});

	it('changes nothing when no line matches', async () => {
		const s = await started('- Sal\n');
		expect(await s.remove(AZEITE)).toEqual({ changed: false, choices: null });
		expect(await readFile(file, 'utf8')).toBe('- Sal\n');
	});

	it('answers the choices for several matching lines and writes nothing', async () => {
		const before = '## Despensa\n- *1 kg* arroz\n## Congelador\n- *500 g* arroz\n';
		const s = await started(before);
		expect(await s.remove(ARROZ)).toEqual({
			changed: false,
			choices: [
				{ index: 1, text: '- *1 kg* arroz' },
				{ index: 3, text: '- *500 g* arroz' }
			]
		});
		expect(await readFile(file, 'utf8')).toBe(before);
		expect(await s.remove(ARROZ, { index: 3, text: '- *500 g* arroz' })).toEqual({ changed: true, choices: null });
		expect(await readFile(file, 'utf8')).toBe('## Despensa\n- *1 kg* arroz\n## Congelador\n');
	});

	it('is a conflict when the chosen line changed', async () => {
		const s = await started('- *1 kg* arroz\n- *500 g* arroz\n');
		await writeFile(file, '- *1 kg* arroz\n- *250 g* arroz\n');
		expect(await refusal(() => s.remove(ARROZ, { index: 1, text: '- *500 g* arroz' }))).toBe('conflict');
		expect(await readFile(file, 'utf8')).toBe('- *1 kg* arroz\n- *250 g* arroz\n');
	});

	it('refuses a line inside a code block', async () => {
		const before = '- Azeite\n```\n- Sal\n```\n';
		const s = await started(before);
		expect(await refusal(() => s.remove(AZEITE, { index: 2, text: '- Sal' }))).toBe('fenced');
		expect(await readFile(file, 'utf8')).toBe(before);
	});
});

describe('PantryStore: the pantry page (#114)', () => {
	const sha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');
	const CRLF_NOTE = '# Despensa\r\n\r\n## Armário\r\n- *1 kg* arroz\r\n\r\n## Congelador\r\n- Ervilhas\r\n';

	it('answers the groups, the text with LF, and the SHA-256 of the file', async () => {
		const s = await started(CRLF_NOTE);
		const view = await s.page();
		expect(view.exists).toBe(true);
		expect(view.text).toBe(CRLF_NOTE.replace(/\r\n/g, '\n'));
		expect(view.sha256).toBe(sha(CRLF_NOTE));
		expect(view.groups.map((g) => g.heading?.title ?? null)).toEqual([null, 'Armário', 'Congelador']);
		expect(view.groups[1]!.items[0]).toMatchObject({ amount: '1 kg', name: 'arroz' });
		const none = await started();
		await rm(file);
		expect(await none.page()).toEqual({ groups: [{ heading: null, items: [] }], text: '', sha256: sha(''), exists: false });
	});

	it('applies the line ops to the file in place, keeps CRLF, and reloads the cache', async () => {
		const s = await started(CRLF_NOTE);
		await s.applyPage({ op: 'set', line: { index: 3, text: '- *1 kg* arroz' }, item: '*500 g* arroz' });
		await s.applyPage({ op: 'add', group: { index: 5, text: '## Congelador' }, item: 'Gelado' });
		await s.applyPage({ op: 'move', line: { index: 3, text: '- *500 g* arroz' }, group: { index: 5, text: '## Congelador' } });
		await s.applyPage({ op: 'renameGroup', group: { index: 2, text: '## Armário' }, name: 'Prateleira' });
		await s.applyPage({ op: 'addGroup', name: 'Frigorífico' });
		await s.applyPage({ op: 'remove', line: { index: 5, text: '- Ervilhas' } });
		expect(await readFile(file, 'utf8')).toBe(
			'# Despensa\r\n\r\n## Prateleira\r\n\r\n## Congelador\r\n- Gelado\r\n- *500 g* arroz\r\n\r\n## Frigorífico\r\n'
		);
		expect(s.lines().map((l) => l.text)).toEqual(['- Gelado', '- *500 g* arroz']);
		expect((await readdir(dir)).sort()).toEqual(['pantry.md']);
	});

	it('creates pantry.md for the first item or group', async () => {
		const s = await started();
		await s.applyPage({ op: 'add', group: null, item: 'Sal' });
		expect(await readFile(file, 'utf8')).toBe('# Despensa\n\n- Sal\n');
		await rm(file);
		await s.applyPage({ op: 'addGroup', name: 'Armário' });
		expect(await readFile(file, 'utf8')).toBe('# Despensa\n\n## Armário\n');
	});

	it('refuses a line that changed since the page read it', async () => {
		const s = await started(CRLF_NOTE);
		await writeFile(file, CRLF_NOTE.replace('*1 kg*', '*2 kg*'));
		expect(await refusal(() => s.applyPage({ op: 'set', line: { index: 3, text: '- *1 kg* arroz' }, item: 'arroz' }))).toBe('conflict');
	});

	it('saves the Markdown when the file is the version the page loaded, and keeps CRLF', async () => {
		const s = await started(CRLF_NOTE);
		const base = (await s.page()).sha256;
		expect(await s.applyPage({ op: 'markdown', base, text: '# Despensa\n\n- Sal\n' })).toBe(true);
		expect(await readFile(file, 'utf8')).toBe('# Despensa\r\n\r\n- Sal\r\n');
		expect(s.lines().map((l) => l.text)).toEqual(['- Sal']);
		// The page's base is now old.
		expect(await refusal(() => s.applyPage({ op: 'markdown', base, text: '- Mel\n' }))).toBe('conflict');
		expect(await readFile(file, 'utf8')).toBe('# Despensa\r\n\r\n- Sal\r\n');
	});

	describe('changes queued offline (#136)', () => {
		function claims() {
			const ids = new Set<string>();
			return {
				ids,
				claim: (id: string) => (ids.has(id) ? false : (ids.add(id), true)),
				release: (id: string) => void ids.delete(id)
			};
		}

		it('adds once for a request id sent twice', async () => {
			const s = await started(CRLF_NOTE);
			const c = claims();
			const op = { op: 'add', group: null, item: 'Sal', requestId: 'req-0123456789abcdef' } as const;
			expect(await s.applyPage(op, c)).toBe(true);
			expect(await s.applyPage(op, c)).toBe(false);
			expect((await readFile(file, 'utf8')).match(/- Sal/g)).toHaveLength(1);
		});

		it('frees the request id when the add is refused, so a resend can apply', async () => {
			const s = await started(CRLF_NOTE);
			const c = claims();
			const op = { op: 'add', group: null, item: 'Mel\nSal', requestId: 'req-0123456789abcdef' } as const;
			expect(await refusal(() => s.applyPage(op, c))).toBe('invalid');
			expect(c.ids.size).toBe(0);
			expect(await s.applyPage({ ...op, item: 'Mel' }, c)).toBe(true);
			expect(c.ids.size).toBe(1);
		});

		it('adds to a group whose heading moved, and to no group when it is gone', async () => {
			const s = await started(CRLF_NOTE);
			await writeFile(file, CRLF_NOTE.replace('## Armário', '- Leite\r\n## Armário'));
			await s.applyPage({ op: 'add', group: { index: 2, text: '## Armário' }, item: 'Mel' });
			expect(await readFile(file, 'utf8')).toContain('## Armário\r\n- *1 kg* arroz\r\n- Mel\r\n');
			await s.applyPage({ op: 'add', group: { index: 6, text: '## Arca' }, item: 'Gelado' });
			expect(await readFile(file, 'utf8')).toBe(
				'# Despensa\r\n\r\n- Leite\r\n- Gelado\r\n## Armário\r\n- *1 kg* arroz\r\n- Mel\r\n\r\n## Congelador\r\n- Ervilhas\r\n'
			);
		});

		it('removes a line that moved, and skips one whose text changed', async () => {
			const s = await started(CRLF_NOTE);
			await writeFile(file, CRLF_NOTE.replace('## Congelador', '## Congelador\r\n- Gelado'));
			await s.applyPage({ op: 'remove', line: { index: 6, text: '- Ervilhas' } });
			expect(await readFile(file, 'utf8')).toBe('# Despensa\r\n\r\n## Armário\r\n- *1 kg* arroz\r\n\r\n## Congelador\r\n- Gelado\r\n');
			expect(await refusal(() => s.applyPage({ op: 'remove', line: { index: 3, text: '- *2 kg* arroz' } }))).toBe('conflict');
		});
	});

	it('creates pantry.md from the Markdown editor, and refuses when it appeared meanwhile', async () => {
		const s = await started();
		const base = (await s.page()).sha256;
		expect(await s.applyPage({ op: 'markdown', base, text: '- Sal\r\n' })).toBe(true);
		expect(await readFile(file, 'utf8')).toBe('- Sal\n');
		expect(await refusal(() => s.applyPage({ op: 'markdown', base, text: '- Mel\n' }))).toBe('conflict');
	});
});

describe('watchPantry', () => {
	it('takes events for pantry.md in any case, and events with no file name', () => {
		expect(isPantryEvent('pantry.md')).toBe(true);
		expect(isPantryEvent('Pantry.MD')).toBe(true);
		expect(isPantryEvent(null)).toBe(true);
		expect(isPantryEvent('dishdown.db')).toBe(false);
		expect(isPantryEvent('dishdown.db-wal')).toBe(false);
		expect(isPantryEvent('.pantry-abc.tmp')).toBe(false);
	});

	it('calls back after pantry.md changes', async () => {
		let calls = 0;
		const handle = watchPantry(
			dir,
			async () => {
				calls++;
			},
			{ debounceMs: 20, log: capturingLogger() }
		);
		try {
			await writeFile(file, '- Sal\n');
			const until = Date.now() + 3000;
			while (calls === 0 && Date.now() < until) await new Promise((r) => setTimeout(r, 25));
			expect(calls).toBeGreaterThan(0);
		} finally {
			handle.close();
		}
	});
});

describe('PantryStore: take from the pantry (#132)', () => {
	const NOTE = '# Despensa\n\n- *1 kg* arroz\n- *500 g* farinha\n- Azeite\n';
	const lines = [
		{ key: ARROZ, name: 'arroz', unit: 'g', quantity: 300 },
		{ key: ingredientKey('farinha', 'g'), name: 'farinha', unit: 'g', quantity: 500 }
	];
	const ARROZ_LINE = { index: 2, text: '- *1 kg* arroz' };
	const FARINHA_LINE = { index: 3, text: '- *500 g* farinha' };
	const both = [
		{ key: ARROZ, line: ARROZ_LINE },
		{ key: ingredientKey('farinha', 'g'), line: FARINHA_LINE }
	];

	function clocked(): { s: PantryStore; now: { t: number } } {
		const now = { t: 1_000_000 };
		const options = ingredientParserOptions({ ...DEFAULT_SETTINGS, recipeLocale: 'pt-PT' });
		return { s: new PantryStore(dir, options, 'pt-PT', new NoteLocks(), () => now.t), now };
	}

	async function listOpCode(run: () => Promise<unknown>): Promise<string> {
		try {
			await run();
		} catch (e) {
			return (e as { code: string }).code;
		}
		throw new Error('not refused');
	}

	it('plans from the file, takes the kept rows in one write, and undoes it', async () => {
		await writeFile(file, NOTE);
		const { s } = clocked();
		expect((await s.usePlan(lines, [])).map((r) => [r.line.index, r.take, r.left])).toEqual([
			[2, 0.3, 0.7],
			[3, 500, 0]
		]);
		const id = await s.take(lines, [], both);
		expect(id).toEqual(expect.any(String));
		expect(await readFile(file, 'utf8')).toBe('# Despensa\n\n- *0,7 kg* arroz\n- Azeite\n');
		expect(s.lines().map((l) => l.text)).toEqual(['- *0,7 kg* arroz', '- Azeite']);
		await s.undoTake(id!);
		expect(await readFile(file, 'utf8')).toBe(NOTE);
		expect(await listOpCode(() => s.undoTake(id!))).toBe('undoExpired');
	});

	it('keeps CRLF line endings', async () => {
		const crlf = NOTE.replace(/\n/g, '\r\n');
		await writeFile(file, crlf);
		const { s } = clocked();
		await s.take(lines, [], [both[0]!]);
		expect(await readFile(file, 'utf8')).toBe(crlf.replace('- *1 kg* arroz', '- *0,7 kg* arroz'));
	});

	it('writes nothing and answers no undo when no row is kept', async () => {
		await writeFile(file, NOTE);
		const { s } = clocked();
		expect(await s.take(lines, [], [])).toBeNull();
		expect(await readFile(file, 'utf8')).toBe(NOTE);
	});

	it('refuses a kept row whose line changed, and writes nothing', async () => {
		await writeFile(file, NOTE.replace('*1 kg* arroz', '*2 kg* arroz'));
		const { s } = clocked();
		expect(await refusal(() => s.take(lines, [], both))).toBe('conflict');
		expect(await readFile(file, 'utf8')).toBe(NOTE.replace('*1 kg* arroz', '*2 kg* arroz'));
	});

	it('refuses the undo when pantry.md changed since, and after its time', async () => {
		await writeFile(file, NOTE);
		const { s, now } = clocked();
		const first = await s.take(lines, [], [both[0]!]);
		await writeFile(file, '# Despensa\n\n- *0,7 kg* arroz\n- *500 g* farinha\n- Azeite\n- Sal\n');
		expect(await listOpCode(() => s.undoTake(first!))).toBe('pantryUndoChanged');
		const second = await s.take([lines[1]!], [], [{ key: both[1]!.key, line: FARINHA_LINE }]);
		now.t += 31_000;
		expect(await listOpCode(() => s.undoTake(second!))).toBe('undoExpired');
		expect(await readFile(file, 'utf8')).toBe('# Despensa\n\n- *0,7 kg* arroz\n- Azeite\n- Sal\n');
	});
});
