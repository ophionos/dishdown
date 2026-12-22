/**
 * Where recipe files live. Replaces Obsidian's App/TFile/TFolder.
 * Paths are relative to the recipes folder, "/" separated, with the ".md".
 */
import { randomBytes } from 'node:crypto';
import { link, mkdir, readdir, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';

export interface RecipeFileInfo {
	/** Relative to the recipes folder, "/" separated, as the file system spells it. */
	path: string;
	mtimeMs: number;
	size: number;
}

export interface RecipeStore {
	/** Every recipe file. An absent recipes folder gives an empty list. */
	list(): Promise<RecipeFileInfo[]>;
	/** The file's text. Rejects when the file is gone. */
	read(path: string): Promise<string>;
	/** Modification time in epoch ms, or null when the file is gone. */
	mtime(path: string): Promise<number | null>;
	/** Replaces the file's text atomically. The file must exist. */
	write(path: string, text: string): Promise<void>;
	/** Creates a new file (and its folders). Rejects with EEXIST and changes nothing when the path exists. */
	create(path: string, text: string): Promise<void>;
	/**
	 * Moves a file. Rejects with EEXIST when another file has the new path.
	 * A change of letter case only is allowed (on Windows it is the same file).
	 */
	rename(from: string, to: string): Promise<void>;
	/**
	 * Moves a note out of the recipes folder into `trash/<stamp>/<path>`, next to
	 * `recipes/` in the data folder. Answers that path,
	 * relative to the data folder. Rejects when the note is gone.
	 */
	trash(path: string, stamp: string): Promise<string>;
}

export class RecipePathError extends Error {}

const RESERVED_NAME = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\..*)?$/i;
// eslint-disable-next-line no-control-regex
const BAD_CHARS = /[\\/:*?"<>|#^[\]\u0000-\u001f]/;

/**
 * A recipe path a client may ask for: "/"-separated, ending in ".md", with no
 * empty, ".", ".." or hidden part (the index skips names that start with "."),
 * no character that Windows or Obsidian refuses, and no reserved Windows name.
 */
export function checkRecipePath(path: string): string {
	const parts = path.split('/');
	if (!path.toLowerCase().endsWith('.md') || path.length > 400) throw new RecipePathError(`Bad recipe path: ${path}`);
	for (const part of parts) {
		if (part === '' || part.startsWith('.') || part.endsWith(' ') || part.endsWith('.') || part.startsWith(' ')) {
			throw new RecipePathError(`Bad recipe path: ${path}`);
		}
		if (BAD_CHARS.test(part) || RESERVED_NAME.test(part)) throw new RecipePathError(`Bad recipe path: ${path}`);
	}
	return path;
}

/** Folders and files whose name starts with "." are skipped (.obsidian, .trash, editor temp files). */
function isHidden(relPath: string): boolean {
	return relPath.split('/').some((part) => part.startsWith('.'));
}

export function toPosixRelative(root: string, absolute: string): string {
	// Not NFC-normalised: the path must still open the file on a file system that
	// stores another normal form. Slugs and titles normalise on their own.
	return relative(root, absolute).split(sep).join('/');
}

/** How often a listing is made when something disappears during it, and the pause between two. */
const LIST_ATTEMPTS = 3;
const LIST_RETRY_MS = 50;

function isGone(e: unknown): boolean {
	const code = (e as NodeJS.ErrnoException).code;
	return code === 'ENOENT' || code === 'ENOTDIR';
}

/**
 * Files below `root` (recursive), as "/"-separated relative paths. [] when `root` is absent.
 * A listing during which a file or folder disappears is made again, because a file that
 * moved can be missing from it (#212). `strict` throws when the listing stays incomplete or
 * a file cannot be examined, instead of leaving it out: for a caller that deletes what no
 * listed file needs. A folder that is there but cannot be read always throws.
 */
export async function listFiles(root: string, accept: (relPath: string) => boolean, strict = false): Promise<RecipeFileInfo[]> {
	for (let attempt = 1; ; attempt++) {
		const { files, problem } = await listOnce(root, accept, strict);
		if (problem === null) return files;
		if (attempt === LIST_ATTEMPTS) {
			if (strict || !isGone(problem)) throw problem;
			return files;
		}
		await new Promise((r) => setTimeout(r, LIST_RETRY_MS));
	}
}

/** One walk. `problem` is the error that made it incomplete, or null. */
async function listOnce(
	root: string,
	accept: (relPath: string) => boolean,
	strict: boolean
): Promise<{ files: RecipeFileInfo[]; problem: unknown }> {
	const files: RecipeFileInfo[] = [];
	let problem: unknown = null;
	// Folder by folder: a recursive readdir rejects as a whole when one subfolder disappears.
	const folders = [root];
	for (let folder = folders.pop(); folder !== undefined; folder = folders.pop()) {
		let entries;
		try {
			entries = await readdir(folder, { withFileTypes: true });
		} catch (e) {
			if (folder === root) {
				if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { files: [], problem: null };
				throw e;
			}
			// An error other than "gone" is the one to report.
			if (problem === null || !isGone(e)) problem = e;
			continue;
		}
		for (const entry of entries) {
			const absolute = join(folder, entry.name);
			const relPath = toPosixRelative(root, absolute);
			if (isHidden(relPath)) continue;
			if (entry.isDirectory()) folders.push(absolute);
			if (!entry.isFile() || !accept(relPath)) continue;
			try {
				const info = await stat(absolute);
				files.push({ path: relPath, mtimeMs: info.mtimeMs, size: info.size });
			} catch (e) {
				if (isGone(e)) problem ??= e;
				else if (strict) throw e;
			}
		}
	}
	files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
	return { files, problem };
}

export class FsRecipeStore implements RecipeStore {
	/** `trashRoot` defaults to `trash/` next to the recipes folder. */
	constructor(
		readonly root: string,
		readonly trashRoot: string = join(dirname(root), 'trash')
	) {}

	list(): Promise<RecipeFileInfo[]> {
		return listFiles(this.root, (p) => p.toLowerCase().endsWith('.md'));
	}

	read(path: string): Promise<string> {
		return readFile(this.absolute(path), 'utf8');
	}

	async mtime(path: string): Promise<number | null> {
		try {
			return (await stat(this.absolute(path))).mtimeMs;
		} catch {
			return null;
		}
	}

	/**
	 * Writes a temp file next to the note, then renames it over the note, so a
	 * reader (the watcher, Obsidian, a sync tool) never sees half a file. The
	 * temp name starts with "." so the index and the image scan skip it.
	 */
	async write(path: string, text: string): Promise<void> {
		const target = this.absolute(path);
		await stat(target); // ENOENT: a write never creates a recipe.
		const temp = join(dirname(target), `.dishdown-${randomBytes(6).toString('hex')}.tmp`);
		try {
			await writeFile(temp, text, 'utf8');
			await rename(temp, target);
		} catch (e) {
			await rm(temp, { force: true });
			throw e;
		}
	}

	/**
	 * The text goes to a temp file, then `link()` puts it at the target: link
	 * fails when the target exists (on every file system, unlike rename, which
	 * replaces it), so a create never overwrites a note.
	 */
	async create(path: string, text: string): Promise<void> {
		const target = this.absolute(checkRecipePath(path));
		await mkdir(dirname(target), { recursive: true });
		const temp = join(dirname(target), `.dishdown-${randomBytes(6).toString('hex')}.tmp`);
		try {
			await writeFile(temp, text, { encoding: 'utf8', flag: 'wx' });
			await link(temp, target);
		} finally {
			await rm(temp, { force: true });
		}
	}

	async rename(from: string, to: string): Promise<void> {
		const source = this.absolute(from);
		const target = this.absolute(checkRecipePath(to));
		await stat(source); // ENOENT when the note is gone
		await mkdir(dirname(target), { recursive: true });
		if (from.toLowerCase() === to.toLowerCase()) {
			// Case only. On a case-sensitive file system another file may have exactly
			// the new name; on Windows the folder lists the source under its old case.
			const names = await readdir(dirname(target));
			const wanted = to.slice(to.lastIndexOf('/') + 1);
			if (names.includes(wanted) && from !== to) throw Object.assign(new Error(`EEXIST: ${to}`), { code: 'EEXIST' });
			await rename(source, target);
			return;
		}
		// link() fails when the target exists, then the source goes.
		await link(source, target);
		await unlink(source);
	}

	async trash(path: string, stamp: string): Promise<string> {
		if (!/^[0-9TZ-]{1,40}$/.test(stamp)) throw new Error(`Bad trash stamp: ${stamp}`);
		const source = this.absolute(path);
		await stat(source); // ENOENT when the note is gone
		const target = join(this.trashRoot, stamp, ...path.split('/'));
		await mkdir(dirname(target), { recursive: true });
		// link() fails when the target exists, so nothing in the trash is overwritten.
		await link(source, target);
		await unlink(source);
		return ['trash', stamp, path].join('/');
	}

	private absolute(path: string): string {
		if (path.includes('\0') || path.split('/').includes('..')) throw new Error(`Bad recipe path: ${path}`);
		return join(this.root, ...path.split('/'));
	}
}
