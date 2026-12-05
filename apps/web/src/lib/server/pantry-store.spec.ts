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
