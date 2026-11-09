import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CORE_VERSION, toLf } from '../src/index.ts';

describe('core placeholder', () => {
	it('exports a version string', () => {
		expect(CORE_VERSION).toMatch(/^\d+\.\d+\.\d+/);
	});

	it('normalises CRLF and lone CR to LF', () => {
		expect(toLf('a\r\nb\rc\n')).toBe('a\nb\nc\n');
	});
});

describe('CRLF fixtures', () => {
	// Guards the .gitattributes rule: if git normalises fixtures to LF, this fails.
	it('keeps the CRLF bytes of crlf-sample.md', () => {
		const path = fileURLToPath(new URL('./fixtures/crlf-sample.md', import.meta.url));
		const text = readFileSync(path, 'utf8');
		expect(text).toContain('\r\n');
		expect(text.replace(/\r\n/g, '')).not.toContain('\n');
	});
});
