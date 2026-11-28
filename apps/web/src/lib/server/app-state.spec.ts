import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { closeOnShutdown, startApp } from './app-state.ts';
import { capturingLogger, EXAMPLES_DATA_DIR } from './test-helpers.ts';

describe('startApp', () => {
	it('deletes an unused imported image older than a day, and keeps a new one', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'dd-start-'));
		try {
			await cp(EXAMPLES_DATA_DIR, dir, { recursive: true });
			const imported = join(dir, 'images', 'imported');
			await mkdir(imported, { recursive: true });
			const old = join(imported, 'bolo-1a2b3c4d.jpg');
			const fresh = join(imported, 'bolo-5e6f7a8b.jpg');
			await writeFile(old, 'x');
			await writeFile(fresh, 'x');
			const twoDaysAgo = (Date.now() - 2 * 24 * 60 * 60 * 1000) / 1000;
			await utimes(old, twoDaysAgo, twoDaysAgo);
			const log = capturingLogger();
			const app = await startApp({ env: { DISHDOWN_DATA_DIR: dir, DISHDOWN_LOCALE: 'pt-PT' }, watch: false, log, database: ':memory:' });
			app.close();
			expect(existsSync(old)).toBe(false);
			expect(existsSync(fresh)).toBe(true);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});
});

describe('closeOnShutdown', () => {
	it('closes the state once, on the first sveltekit:shutdown event', () => {
		const target = new EventEmitter();
		let closed = 0;
		closeOnShutdown({ close: () => void closed++ }, target);
		expect(closed).toBe(0);
		target.emit('sveltekit:shutdown', 'SIGTERM');
		target.emit('sveltekit:shutdown', 'SIGINT');
		expect(closed).toBe(1);
	});

	it('ignores other events', () => {
		const target = new EventEmitter();
		let closed = 0;
		closeOnShutdown({ close: () => void closed++ }, target);
		target.emit('SIGTERM');
		expect(closed).toBe(0);
	});
});
