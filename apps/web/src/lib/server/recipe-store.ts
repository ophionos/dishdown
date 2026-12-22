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

/**
 * Files below `root` (recursive), as "/"-separated relative paths. [] when `root` is absent.
 * `strict` throws when a file is there but cannot be examined, instead of leaving it out:
 * for a caller that deletes what no listed file needs.
 */
export async function listFiles(root: string, accept: (relPath: string) => boolean, strict = false): Promise<RecipeFileInfo[]> {
	let entries;
	try {
		entries = await readdir(root, { recursive: true, withFileTypes: true });
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
		throw e;
	}
	const files: RecipeFileInfo[] = [];
	for (const entry of entries) {
		if (!entry.isFile()) continue;
		const absolute = join(entry.parentPath, entry.name);
		const relPath = toPosixRelative(root, absolute);
		if (isHidden(relPath) || !accept(relPath)) continue;
		try {
			const info = await stat(absolute);
			files.push({ path: relPath, mtimeMs: info.mtimeMs, size: info.size });
		} catch (e) {
			// Deleted between readdir and stat: it is simply not there.
			if (strict && (e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
		}
	}
	return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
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
