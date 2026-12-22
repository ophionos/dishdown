/**
 * The in-memory recipe index (parse once). `sync()` lists the
 * recipes folder, compares each file's mtime and size with what the index
 * holds, and reparses only the files that are new or changed. The watcher
 * calls it after a debounce; tests call it directly.
 *
 * A file that fails to read or parse is logged and skipped (its previous good
 * version, if any, stays). One broken file never takes the index down.
 */
import { createHash } from 'node:crypto';
import type { RecipeBoxSettings } from '@dishdown/core';
import type { RecipeStore } from './recipe-store.ts';
import { assignSlugs } from './slug.ts';
import { parseRecipeText, type ParsedRecipe } from './recipe-parse.ts';
import type { AttachmentIndex } from './attachments.ts';
import { flatParsed } from './recipe-refs.ts';

export interface IndexedRecipe extends ParsedRecipe {
	slug: string;
	mtimeMs: number;
	size: number;
	/** SHA-256 of the file's text: finds a note again after a rename outside Dishdown. */
	hash: string;
}

export interface SyncResult {
	added: string[];
	changed: string[];
	removed: string[];
	/** The content hash of each removed note, by path. */
	removedHashes: Map<string, string>;
	failed: string[];
	attachmentsChanged: boolean;
}

export interface Logger {
	info(message: string): void;
	warn(message: string): void;
	error(message: string, error?: unknown): void;
}

export const consoleLogger: Logger = {
	info: (m) => console.log(`[dishdown] ${m}`),
	warn: (m) => console.warn(`[dishdown] ${m}`),
	error: (m, e) => console.error(`[dishdown] ${m}`, e ?? '')
};

/** A link target or a path as a lookup key: trimmed, no ".md", NFC, lower case. */
function linkKey(target: string): string {
	return target.trim().replace(/\.md$/i, '').normalize('NFC').toLowerCase();
}

export class RecipeIndex {
	private byPath = new Map<string, IndexedRecipe>();
	/** `all()` result; set to null wherever `byPath` changes. */
	private sorted: readonly IndexedRecipe[] | null = null;
	private bySlugMap = new Map<string, IndexedRecipe>();
	/** Lower-cased NFC title -> recipes, for wikilinks by name. */
	private byTitle = new Map<string, IndexedRecipe[]>();
	/** Lower-cased NFC path without ".md" -> recipe, for wikilinks by path. */
	private byLinkPath = new Map<string, IndexedRecipe>();
	/** Lower-cased NFC file name without ".md" -> every recipe with it, for recipe references. */
	private byBasename = new Map<string, IndexedRecipe[]>();
	/** Path of a recipe -> the recipes that use it as an ingredient (#128), sorted by title. */
	private usedInMap = new Map<string, IndexedRecipe[]>();
	/** Size and mtime of files that failed to parse, so they are not retried until they change. */
	private failedStamp = new Map<string, string>();
	/** Size and mtime of files that could not be read. They are retried on every sync, and logged once. */
	private unreadStamp = new Map<string, string>();
	/** True after an image scan failed, so that the next failure is not logged again. */
	private scanFailed = false;
	private running: Promise<SyncResult> | null = null;
	private syncListeners = new Set<(result: SyncResult) => void>();
	private queued: Promise<SyncResult> | null = null;

	/** Increases on every change to the recipes or the attachments. Caches key on it. */
	generation = 0;

	constructor(
		private readonly store: RecipeStore,
		private readonly settings: RecipeBoxSettings,
		readonly attachments: AttachmentIndex | null,
		private readonly log: Logger = consoleLogger
	) {}

	get size(): number {
		return this.byPath.size;
	}

	/**
	 * Every recipe, sorted by title. The same array comes back until the
	 * recipes change; callers must not change it.
	 */
	all(): readonly IndexedRecipe[] {
		this.sorted ??= [...this.byPath.values()].sort((a, b) => a.title.localeCompare(b.title) || (a.path < b.path ? -1 : 1));
		return this.sorted;
	}

	bySlug(slug: string): IndexedRecipe | undefined {
		return this.bySlugMap.get(slug);
	}

	byFilePath(path: string): IndexedRecipe | undefined {
		return this.byPath.get(path);
	}

	/**
	 * The recipe a wikilink target names, for a link on a page: "Arroz doce",
	 * "Sobremesas/Arroz doce", with or without ".md", case-insensitive, like
	 * Obsidian. Tries the path, then a file name that one recipe has, then the
	 * title; a bare name that several recipes share resolves to the one with
	 * the shortest path.
	 */
	resolveWikilink(target: string): IndexedRecipe | null {
		const key = linkKey(target);
		if (!key) return null;
		return this.byLinkPath.get(key) ?? this.uniqueByBasename(key) ?? this.byTitle.get(key)?.[0] ?? null;
	}

	/**
	 * The recipe a recipe reference (#36) names. Stricter than `resolveWikilink`,
	 * because it decides what goes on the shopping list: a target with a "/" is a
	 * path; a bare name must be the file name of exactly one recipe. A missing
	 * or ambiguous name gives null, and there is no title fallback.
	 */
	resolveRecipeRef(target: string): IndexedRecipe | null {
		const key = linkKey(target);
		if (!key) return null;
		if (key.includes('/')) return this.byLinkPath.get(key) ?? null;
		return this.uniqueByBasename(key);
	}

	/**
	 * The recipes whose ingredient lines reference the recipe at `path` (#128),
	 * resolved like the shopping list. Not the recipe itself; each one once.
	 */
	usedIn(path: string): readonly IndexedRecipe[] {
		return this.usedInMap.get(path) ?? [];
	}

	private uniqueByBasename(key: string): IndexedRecipe | null {
		const list = this.byBasename.get(key);
		return list?.length === 1 ? list[0]! : null;
	}

	/** Runs after each sync that changed the recipes, before the sync's promise settles. */
	onSynced(listener: (result: SyncResult) => void): () => void {
		this.syncListeners.add(listener);
		return () => this.syncListeners.delete(listener);
	}

	/**
	 * Brings the index up to date with the files. Calls never overlap: a call
	 * made while one runs waits for it and then runs once more.
	 */
	sync(): Promise<SyncResult> {
		if (this.running) {
			// Every call made during a run shares one follow-up run.
			this.queued ??= this.running.then(
				() => this.startQueued(),
				() => this.startQueued()
			);
			return this.queued;
		}
		this.running = this.runSync().finally(() => {
			this.running = null;
		});
		return this.running;
	}

	private startQueued(): Promise<SyncResult> {
		this.queued = null;
		return this.sync();
	}

	private async runSync(): Promise<SyncResult> {
		const result: SyncResult = { added: [], changed: [], removed: [], removedHashes: new Map(), failed: [], attachmentsChanged: false };
		const files = await this.store.list();
		const seen = new Set<string>();

		for (const file of files) {
			seen.add(file.path);
			const known = this.byPath.get(file.path);
			const stamp = `${file.mtimeMs}:${file.size}`;
			if (known && known.mtimeMs === file.mtimeMs && known.size === file.size) continue;
			// A file that failed to parse is retried only once it changes again.
			if (this.failedStamp.get(file.path) === stamp) continue;
			let text: string;
			try {
				text = await this.store.read(file.path);
			} catch (e) {
				if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
					seen.delete(file.path);
					continue;
				}
				// No permission, or locked by another program. The end of that changes
				// neither the mtime nor the size, so the next sync reads the file again.
				result.failed.push(file.path);
				if (this.unreadStamp.get(file.path) !== stamp) {
					this.log.error(`Could not read ${file.path}; ${known ? 'keeping the previous version' : 'skipping it'} until it can be read.`, e);
				}
				this.unreadStamp.set(file.path, stamp);
				continue;
			}
			this.unreadStamp.delete(file.path);
			try {
				const parsed = parseRecipeText(file.path, text, this.settings, file.mtimeMs);
				for (const warning of parsed.warnings) this.log.warn(`${file.path}: ${warning.message}`);
				const hash = createHash('sha256').update(text, 'utf8').digest('hex');
				this.byPath.set(file.path, { ...parsed, slug: known?.slug ?? '', mtimeMs: file.mtimeMs, size: file.size, hash });
				this.sorted = null;
				this.failedStamp.delete(file.path);
				(known ? result.changed : result.added).push(file.path);
			} catch (e) {
				this.failedStamp.set(file.path, stamp);
				result.failed.push(file.path);
				this.log.error(`Could not parse ${file.path}; ${known ? 'keeping the previous version' : 'skipping it'}.`, e);
			}
		}

		for (const path of [...this.byPath.keys()]) {
			if (!seen.has(path)) {
				result.removedHashes.set(path, this.byPath.get(path)!.hash);
				this.byPath.delete(path);
				this.sorted = null;
				result.removed.push(path);
			}
		}
		for (const stamps of [this.failedStamp, this.unreadStamp]) {
			for (const path of [...stamps.keys()]) if (!seen.has(path)) stamps.delete(path);
		}

		if (this.attachments) {
			try {
				result.attachmentsChanged = await this.attachments.scan();
				this.scanFailed = false;
			} catch (e) {
				// `byPath` is already changed: without the steps below, a new recipe has no
				// address until another note changes. The next sync scans again.
				if (!this.scanFailed) this.log.error('Could not list the images; keeping the previous list until it can be read.', e);
				this.scanFailed = true;
			}
		}

		const recipesChanged = result.added.length + result.changed.length + result.removed.length > 0;
		if (recipesChanged) {
			this.sorted = null;
			this.rebuildLookups();
		}
		if (recipesChanged || result.attachmentsChanged) this.generation++;
		if (recipesChanged) {
			for (const listener of this.syncListeners) {
				try {
					listener(result);
				} catch (e) {
					this.log.error('A listener after the index sync failed.', e);
				}
			}
		}
		return result;
	}

	private rebuildLookups(): void {
		const slugs = assignSlugs([...this.byPath.keys()]);
		this.bySlugMap = new Map();
		this.byTitle = new Map();
		this.byLinkPath = new Map();
		this.byBasename = new Map();
		const ordered = [...this.byPath.values()].sort((a, b) => a.path.length - b.path.length || (a.path < b.path ? -1 : 1));
		for (const recipe of ordered) {
			recipe.slug = slugs.get(recipe.path)!;
			this.bySlugMap.set(recipe.slug, recipe);
			const pathKey = linkKey(recipe.path);
			this.byLinkPath.set(pathKey, recipe);
			const baseKey = pathKey.slice(pathKey.lastIndexOf('/') + 1);
			this.byBasename.set(baseKey, [...(this.byBasename.get(baseKey) ?? []), recipe]);
			const titleKey = recipe.title.normalize('NFC').toLowerCase();
			const list = this.byTitle.get(titleKey) ?? [];
			list.push(recipe);
			this.byTitle.set(titleKey, list);
		}
		this.usedInMap = new Map();
		for (const user of this.all()) {
			const targets = new Set<string>();
			for (const parsed of flatParsed(user)) {
				if (!parsed?.recipeRef) continue;
				const found = this.resolveRecipeRef(parsed.recipeRef.target);
				if (found && found.path !== user.path) targets.add(found.path);
			}
			for (const path of targets) {
				const list = this.usedInMap.get(path) ?? [];
				list.push(user);
				this.usedInMap.set(path, list);
			}
		}
	}
}
