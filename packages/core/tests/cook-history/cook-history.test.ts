import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
	FrontmatterWriteError,
	setFrontmatterKeys
} from '../../src/note-write/frontmatter-write.ts';
import {
	cookHistoryEdits,
	isCookDate,
	newCookHistoryId,
	readCookHistory,
	writeCookHistory,
	type CookHistoryEntry
} from '../../src/cook-history/cook-history.ts';
import { parseFrontmatter, splitFrontmatter } from '../../src/index.ts';
import { readRecipeMeta } from '../../src/parser/recipe-meta-read.ts';
import { DEFAULT_SETTINGS } from '../../src/settings/settings-defaults.ts';

const SETTINGS = { ...DEFAULT_SETTINGS, recipeLocale: 'pt-PT' };

const BODY_LF = '# Enchiladas\n\n---\n\n- *2* wraps\n\n---\n\n1. Fazer.\n\n```\n---\nnot: frontmatter\n```\n';
const NOTE_LF = `---\ntags:\n  - Food\nsource: https://example.pt/a?b=1#c\ntype: \nserving size: "2"\n# a comment\ncreated: 2025-08-20 01:47\n---\n${BODY_LF}`;
const NOTE_CRLF = NOTE_LF.replace(/\n/g, '\r\n');

const entry = (over: Partial<CookHistoryEntry> = {}): CookHistoryEntry => ({
	id: 'ms9owjeh-vfqj',
	date: '2026-08-01',
	note: 'Nice!',
	photo: null,
	by: null,
	...over
});

function body(text: string): string {
	return splitFrontmatter(text.replace(/^﻿/, '')).body;
}

describe('setFrontmatterKeys', () => {
	it('returns the note unchanged for no edits, trailing spaces and comments included', () => {
		expect(setFrontmatterKeys(NOTE_LF, {})).toBe(NOTE_LF);
		expect(setFrontmatterKeys(NOTE_CRLF, {})).toBe(NOTE_CRLF);
	});

	it('replaces one key and keeps every other line byte for byte (CRLF)', () => {
		const out = setFrontmatterKeys(NOTE_CRLF, { tags: ['Food', 'Fish'] });
		expect(out).toBe(NOTE_CRLF.replace('tags:\r\n  - Food\r\n', 'tags:\r\n  - Food\r\n  - Fish\r\n'));
		expect(out.includes('\n') && !/[^\r]\n/.test(out)).toBe(true);
	});

	it('adds a key at the end of the block and removes it again', () => {
		const added = setFrontmatterKeys(NOTE_LF, { lastMade: '2026-08-01' });
		expect(added).toContain('created: 2025-08-20 01:47\nlastMade: 2026-08-01\n---\n');
		expect(body(added)).toBe(BODY_LF);
		expect(setFrontmatterKeys(added, { lastMade: undefined })).toBe(NOTE_LF);
	});

	it('creates a block for a note without frontmatter, with its line endings', () => {
		const crlf = '# Sopa\r\n\r\n- 1 cebola\r\n';
		expect(setFrontmatterKeys(crlf, { cookedCount: 1 })).toBe(`---\r\ncookedCount: 1\r\n---\r\n${crlf}`);
		expect(setFrontmatterKeys('# Sopa\n', {})).toBe('# Sopa\n');
	});

	it('keeps a byte order mark and handles an empty block', () => {
		expect(setFrontmatterKeys('﻿---\na: 1\n---\nx\n', { a: 2 })).toBe('﻿---\na: 2\n---\nx\n');
		expect(setFrontmatterKeys('---\n---\nx\n', { a: 1 })).toBe('---\na: 1\n---\nx\n');
	});

	it('handles a list at column 0 and a quoted key', () => {
		const note = '---\ntags:\n- Food\n"odd: key": 1\nb: 2\n---\nx\n';
		expect(setFrontmatterKeys(note, { tags: undefined })).toBe('---\n"odd: key": 1\nb: 2\n---\nx\n');
		expect(setFrontmatterKeys(note, { 'odd: key': 3 })).toBe('---\ntags:\n- Food\n"odd: key": 3\nb: 2\n---\nx\n');
	});

	it('refuses a block that does not parse, or a duplicate key', () => {
		expect(() => setFrontmatterKeys('---\na: [1\n---\nx\n', { a: 1 })).toThrow(FrontmatterWriteError);
		expect(() => setFrontmatterKeys('---\n- 1\n---\nx\n', { a: 1 })).toThrow(FrontmatterWriteError);
	});
});

describe('cook history', () => {
	it('reads entries newest first, with ids for entries that have none', () => {
		const fm = {
			cookHistory: [
				{ date: '2026-07-01', note: null },
				{ id: 'b-1', date: '2026-08-01', note: 'x', photo: 'images/cooked/b.jpg', by: 'ana' },
				{ note: 'no date' },
				'junk'
			]
		};
		expect(readCookHistory(fm)).toEqual([
			{ id: 'b-1', date: '2026-08-01', note: 'x', photo: 'images/cooked/b.jpg', by: 'ana' },
			{ id: 'd20260701-0', date: '2026-07-01', note: '', photo: null, by: null }
		]);
		expect(readCookHistory({})).toEqual([]);
	});

	it('writes the array, lastMade and cookedCount, and changes only the frontmatter (CRLF)', () => {
		const out = writeCookHistory(NOTE_CRLF, [entry(), entry({ id: 'a-2', date: '2026-09-02', note: '', by: 'ana' })], SETTINGS);
		expect(body(out)).toBe(body(NOTE_CRLF));
		expect(out).toContain(
			'cookHistory:\r\n  - id: a-2\r\n    date: 2026-09-02\r\n    note: ""\r\n    by: ana\r\n  - id: ms9owjeh-vfqj\r\n    date: 2026-08-01\r\n    note: Nice!\r\nlastMade: 2026-09-02\r\ncookedCount: 2\r\n---\r\n'
		);
		const { data } = parseFrontmatter(out);
		expect(readRecipeMeta(data, SETTINGS)).toMatchObject({ cookedCount: 2, lastMade: '2026-09-02' });
		expect(readCookHistory(data).map((e) => e.id)).toEqual(['a-2', 'ms9owjeh-vfqj']);
	});

	it('removes the three keys when the last entry goes', () => {
		const one = writeCookHistory(NOTE_LF, [entry()], SETTINGS);
		expect(writeCookHistory(one, [], SETTINGS)).toBe(NOTE_LF);
	});

	it('writes the count to the alias the note already uses', () => {
		const note = '---\nTimes_Cooked: 4\n---\nx\n';
		const edits = cookHistoryEdits(parse('Times_Cooked: 4'), [entry()], SETTINGS);
		expect(Object.keys(edits)).toEqual(['cookHistory', 'lastMade', 'Times_Cooked']);
		const out = writeCookHistory(note, [entry()], SETTINGS);
		expect(out.match(/Times_Cooked: 1/g)).toHaveLength(1);
		expect(out).not.toContain('cookedCount');
	});

	it('keeps a plugin-written body section as it is', () => {
		const note = '---\ncookHistory:\n  - id: a\n    date: 2026-08-01\n    note: Nice!\n---\n# T\n\n## Cook History\n- **2026-08-01:** Nice! <!--rb-id:a-->\n  ![[p.jpg|200]]\n';
		const out = writeCookHistory(note, [entry({ id: 'a' }), entry({ id: 'b', date: '2026-09-01', note: '' })], SETTINGS);
		expect(body(out)).toBe(body(note));
	});

	it('validates dates and makes plugin-style ids', () => {
		expect(isCookDate('2026-02-28')).toBe(true);
		expect(isCookDate('2026-02-30')).toBe(false);
		expect(isCookDate('26-02-01')).toBe(false);
		expect(newCookHistoryId(0, () => 0.5)).toMatch(/^0-[a-z0-9]{4}$/);
	});
});
