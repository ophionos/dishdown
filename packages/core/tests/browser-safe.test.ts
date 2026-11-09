// Core is imported by the browser bundle (scaling, timers, gallery sort and
// filter). This guards that no source file reaches for a Node built-in.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('../src', import.meta.url));

function sourceFiles(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
		entry.isDirectory() ? sourceFiles(join(dir, entry.name)) : entry.name.endsWith('.ts') ? [join(dir, entry.name)] : []
	);
}

describe('browser safety', () => {
	it('has no Node built-in imports or globals in src', () => {
		const files = sourceFiles(SRC);
		expect(files.length).toBeGreaterThan(40);
		const offenders = files.filter((file) => {
			const text = readFileSync(file, 'utf8');
			return /from\s+["']node:|require\(|\bprocess\.|\bBuffer\b/.test(text);
		});
		expect(offenders).toEqual([]);
	});
});
