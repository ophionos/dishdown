/**
 * Watches the recipes and images folders and keeps the index current.
 *
 * Events are debounced, then the index syncs: it lists the folder and reparses
 * only the files whose mtime or size changed. This covers adds, changes,
 * deletes and renames (of files and of folders), editor save-by-rename, and
 * events with no file name, without trusting fs.watch's event details, which
 * differ between Windows, macOS and Linux.
 *
 * `fs.watch` with `recursive: true` works on Windows and macOS, and on Linux
 * since Node 20.
 */
import { watch, type FSWatcher } from 'node:fs';
import { consoleLogger, type Logger } from './recipe-index.ts';

export interface WatchHandle {
	close(): void;
	/** Resolves when no sync is pending or running. For tests. */
	idle(): Promise<void>;
}

export interface WatchOptions {
	debounceMs?: number;
	log?: Logger;
}

export function watchFolders(dirs: readonly string[], onChange: () => Promise<unknown>, options: WatchOptions = {}): WatchHandle {
	const debounceMs = options.debounceMs ?? 150;
	const log = options.log ?? consoleLogger;
	const watchers: FSWatcher[] = [];
	let timer: ReturnType<typeof setTimeout> | null = null;
	let running: Promise<void> | null = null;
	let dirty = false;
	let closed = false;

	const run = (): void => {
		timer = null;
		if (closed) return;
		if (running) {
			dirty = true;
			return;
		}
		dirty = false;
		running = onChange()
			.then(
				() => undefined,
				(e: unknown) => log.error('Recipe index sync failed; the watcher keeps running.', e)
			)
			.finally(() => {
				running = null;
				if (dirty && !closed) schedule();
			});
	};

	const schedule = (): void => {
		if (closed) return;
		if (timer) clearTimeout(timer);
		timer = setTimeout(run, debounceMs);
	};

	for (const dir of dirs) {
		try {
			const watcher = watch(dir, { recursive: true, persistent: false }, () => schedule());
			watcher.on('error', (e) => log.error(`Watcher error on ${dir}; the index may be stale until the next change.`, e));
			watchers.push(watcher);
		} catch (e) {
			log.warn(`Not watching ${dir}: ${(e as Error).message}`);
		}
	}

	return {
		close() {
			closed = true;
			if (timer) clearTimeout(timer);
			for (const watcher of watchers) watcher.close();
		},
		async idle() {
			while (timer || running) {
				if (running) await running;
				else await new Promise((r) => setTimeout(r, debounceMs));
			}
		}
	};
}
