/**
 * One write per note at a time, shared by every writer of recipe files: the
 * cook history, the structured editor, the Markdown editor, create and rename
 * (DESIGN.md §11 step 6). Each task reads the file again inside its turn, so
 * a check against what the page loaded runs against the current text.
 */
export class NoteLocks {
	/** Path -> the tail of its queue. */
	private queues = new Map<string, Promise<unknown>>();

	/**
	 * Runs `task` after every earlier task on `path`. The key is lower-cased:
	 * on Windows "Bolo.md" and "bolo.md" are one file.
	 */
	serial<T>(path: string, task: () => Promise<T>): Promise<T> {
		path = path.toLowerCase();
		const previous = this.queues.get(path) ?? Promise.resolve();
		const run = previous.then(task, task);
		const tail = run.catch(() => undefined);
		this.queues.set(path, tail);
		void tail.then(() => {
			if (this.queues.get(path) === tail) this.queues.delete(path);
		});
		return run;
	}

	/**
	 * Runs `task` holding several paths (a rename holds the old and the new
	 * one). Paths are taken in sorted order, so two calls never wait on each other.
	 */
	serialAll<T>(paths: readonly string[], task: () => Promise<T>): Promise<T> {
		const keys = [...new Set(paths.map((p) => p.toLowerCase()))].sort();
		const step = (i: number): Promise<T> => (i === keys.length ? task() : this.serial(keys[i]!, () => step(i + 1)));
		return step(0);
	}
}
