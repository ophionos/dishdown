import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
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

	it('reloads the gram weights when mapping.json changes on disk, and notifies the list (#166)', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'dd-start-'));
		try {
			await cp(EXAMPLES_DATA_DIR, dir, { recursive: true, filter: (src) => !src.includes('.db') });
			await mkdir(join(dir, 'nutrition'), { recursive: true });
			const app = await startApp({ env: { DISHDOWN_DATA_DIR: dir, DISHDOWN_LOCALE: 'pt-PT' }, log: capturingLogger(), database: ':memory:', shippedNutrition: {} });
			try {
				const revisions: number[] = [];
				app.grocery.subscribe((r) => revisions.push(r));
				expect(app.nutrition.densityOverrides()).toEqual([]);
				const weights = [{ key: 'farinha', unit: 'ml', grams: 0.5 }];
				await writeFile(join(dir, 'nutrition', 'mapping.json'), JSON.stringify({ format: 1, foods: {}, weights }));
				await vi.waitFor(() => expect(app.nutrition.densityOverrides()).toEqual(weights), { timeout: 5000, interval: 50 });
				expect(revisions.length).toBeGreaterThan(0);
			} finally {
				app.close();
			}
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});

	// #184: the first gram weight creates nutrition/ while the server runs; a later
	// outside edit of mapping.json must still apply. The same after the folder is made again.
	it('watches mapping.json in a nutrition folder created after the start, and in one created again', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'dd-start-'));
		try {
			await cp(EXAMPLES_DATA_DIR, dir, { recursive: true, filter: (src) => !src.includes('.db') });
			await rm(join(dir, 'nutrition'), { recursive: true, force: true });
			const app = await startApp({ env: { DISHDOWN_DATA_DIR: dir, DISHDOWN_LOCALE: 'pt-PT' }, log: capturingLogger(), database: ':memory:', shippedNutrition: {} });
			const mapping = join(dir, 'nutrition', 'mapping.json');
			const writeWeights = (grams: number) => {
				const weights = [{ key: 'farinha', unit: 'ml', grams }];
				return writeFile(mapping, JSON.stringify({ format: 1, foods: {}, weights })).then(() => weights);
			};
			const waitFor = (weights: unknown) =>
				vi.waitFor(() => expect(app.nutrition.densityOverrides()).toEqual(weights), { timeout: 5000, interval: 50 });
			try {
				expect(app.nutrition.densityOverrides()).toEqual([]);
				await mkdir(join(dir, 'nutrition'));
				await waitFor([]);
				// Let the data-folder watch see the new folder before the file is written.
				await new Promise((r) => setTimeout(r, 400));
				await waitFor(await writeWeights(0.5));
				await new Promise((r) => setTimeout(r, 300));
				await waitFor(await writeWeights(0.6));

				await rm(join(dir, 'nutrition'), { recursive: true, force: true });
				await new Promise((r) => setTimeout(r, 400));
				await mkdir(join(dir, 'nutrition'));
				await new Promise((r) => setTimeout(r, 400));
				await waitFor(await writeWeights(0.7));
				await new Promise((r) => setTimeout(r, 300));
				await waitFor(await writeWeights(0.8));
			} finally {
				app.close();
			}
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
