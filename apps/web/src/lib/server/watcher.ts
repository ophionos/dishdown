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
import { statSync, watch, type FSWatcher } from 'node:fs';
import { consoleLogger, type Logger } from './recipe-index.ts';

export interface WatchHandle {
	/** Watches the folders as they are now, and syncs when one appeared, disappeared or was made again. */
	refresh(): void;
	close(): void;
	/** Resolves when no sync is pending or running. For tests. */
	idle(): Promise<void>;
}

export interface WatchOptions {
	debounceMs?: number;
	log?: Logger;
}

/**
 * Which folder is at `path` now: null when there is none. A folder that was removed and
 * made again has another inode (or creation time), so its old watch is replaced (#184).
 */
export function folderIdentity(path: string): string | null {
	try {
		const stats = statSync(path);
		return stats.isDirectory() ? `${stats.dev}:${stats.ino}:${stats.birthtimeMs}` : null;
	} catch {
		return null;
	}
}

/** Watches `dirs`. One that is absent is watched after a `refresh()` finds it (#213). */
export function watchFolders(dirs: readonly string[], onChange: () => Promise<unknown>, options: WatchOptions = {}): WatchHandle {
	const debounceMs = options.debounceMs ?? 150;
	const log = options.log ?? consoleLogger;
	/** The open watch per folder, and which folder it is on. */
	const watched = new Map<string, { watcher: FSWatcher; folder: string }>();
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

	/** Opens the watch on the folder that is at `dir` now. True when it is another folder than before, or none. */
	const open = (dir: string): boolean => {
		const folder = folderIdentity(dir);
		const old = watched.get(dir);
		if (folder === (old?.folder ?? null)) return false;
		old?.watcher.close();
		watched.delete(dir);
		if (folder === null) return true;
		try {
			const watcher = watch(dir, { recursive: true, persistent: false }, () => schedule());
			watcher.on('error', (e) => {
				log.error(`Watcher error on ${dir}; the index may be stale until the next change.`, e);
				// An error ends the watch: `refresh` can open it again.
				if (watched.get(dir)?.watcher === watcher) watched.delete(dir);
			});
			watched.set(dir, { watcher, folder });
		} catch (e) {
			log.warn(`Not watching ${dir}: ${(e as Error).message}`);
		}
		return true;
	};
	for (const dir of dirs) open(dir);

	return {
		refresh() {
			if (closed) return;
			// Every folder, not only the first that changed. The sync comes after the watch is
			// open, so it finds what was written before.
			if (dirs.map((dir) => open(dir)).includes(true)) schedule();
		},
		close() {
			closed = true;
			if (timer) clearTimeout(timer);
			for (const { watcher } of watched.values()) watcher.close();
		},
		async idle() {
			while (timer || running) {
				if (running) await running;
				else await new Promise((r) => setTimeout(r, debounceMs));
			}
		}
	};
}
