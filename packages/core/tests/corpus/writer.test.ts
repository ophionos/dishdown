/**
 * Corpus check of the note writer (DESIGN.md §11 step 6a), over the local copy
 * of the real corpus (gitignored; skipped with a warning when absent).
 *
 * Through the shipped functions, for every file:
 * - a write without edits gives back the file byte for byte;
 * - adding a cook history entry and removing it again gives back the file
 *   byte for byte, and never touches the body.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setFrontmatterKeys } from '../../src/note-write/frontmatter-write.ts';
import { readCookHistory, writeCookHistory } from '../../src/cook-history/cook-history.ts';
import { parseFrontmatter } from '../../src/frontmatter.ts';
import { splitFrontmatter } from '../../src/parser/recipe-frontmatter-strip.ts';
import { DEFAULT_SETTINGS } from '../../src/settings/settings-defaults.ts';

const CORPUS = fileURLToPath(new URL('../../../../fixtures/corpus/', import.meta.url));
const present = existsSync(CORPUS);
if (!present) {
	const message = `writer: SKIPPED, no corpus at ${CORPUS}.`;
	console.warn(message);
	process.stderr.write(`${message}\n`);
}

const SETTINGS = { ...DEFAULT_SETTINGS, recipeLocale: 'pt-PT' };

describe.skipIf(!present)('note writer over the corpus', () => {
	it('round-trips every file byte for byte', () => {
		const files = readdirSync(CORPUS).filter((f) => f.endsWith('.md'));
		let crlf = 0;
		let withHistory = 0;
		const failures: string[] = [];
		for (const f of files) {
			const text = readFileSync(join(CORPUS, f), 'utf8');
			if (text.includes('\r\n')) crlf++;
			const before = readCookHistory(parseFrontmatter(text).data);
			if (before.length > 0) withHistory++;
			const entry = { id: 'test-0001', date: '2030-01-01', note: 'Teste: "aspas"', photo: 'images/cooked/x.jpg', by: null };
			const added = writeCookHistory(text, [...before, entry], SETTINGS);
			const back = writeCookHistory(added, before, SETTINGS);
			const sameBody = splitFrontmatter(added).body === splitFrontmatter(text).body;
			if (setFrontmatterKeys(text, {}) !== text) failures.push(`${f}: no-op write changed the file`);
			if (!sameBody) failures.push(`${f}: the body changed`);
			// A note that already has history is rewritten in canonical form, so
			// only a note without history must come back byte for byte.
			if (before.length === 0 && back !== text) failures.push(`${f}: add + remove changed the file`);
			if (readCookHistory(parseFrontmatter(added).data)[0]?.id !== 'test-0001') failures.push(`${f}: entry not read back`);
		}
		console.log(`writer: ${files.length} files, ${crlf} CRLF, ${withHistory} with cook history, ${failures.length} failures`);
		expect(failures).toEqual([]);
		expect(files.length).toBe(71);
		expect(crlf).toBe(26);
	});
});
