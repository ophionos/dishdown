/**
 * Where recipe files live. Replaces Obsidian's App/TFile/TFolder (DESIGN.md §5).
 * Paths are relative to the recipes folder, "/" separated, with the ".md".
 */
import { randomBytes } from 'node:crypto';
import { readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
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

/** Files below `root` (recursive), as "/"-separated relative paths. [] when `root` is absent. */
export async function listFiles(root: string, accept: (relPath: string) => boolean): Promise<RecipeFileInfo[]> {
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
		} catch {
			// Deleted between readdir and stat: it is simply not there.
		}
	}
	return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

export class FsRecipeStore implements RecipeStore {
	constructor(readonly root: string) {}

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

	private absolute(path: string): string {
		if (path.includes('\0') || path.split('/').includes('..')) throw new Error(`Bad recipe path: ${path}`);
		return join(this.root, ...path.split('/'));
	}
}
