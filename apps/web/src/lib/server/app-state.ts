/**
 * The process-wide app state: configuration, the recipe index, the watcher and
 * the SQLite database with the shopping list.
 *
 * Started by the `init` hook in hooks.server.ts, which SvelteKit runs before
 * the first request (adapter-node awaits it at startup, so a bad DISHDOWN_LOCALE
 * stops the process before it listens). The hook skips this while building,
 * so `vite build` never needs a data folder. `getApp()` also starts it lazily,
 * as a fallback for code paths that run before or without the hook.
 *
 * The state lives on globalThis, not in a module variable: in `vite dev` a
 * server module can be evaluated again on reload, and a module variable would
 * start a second index and a second watcher each time.
 */
import type { EventEmitter } from 'node:events';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_SETTINGS, ingredientParserOptions, notesHeadingFor, type GramWeight, type RecipeBoxSettings } from '@dishdown/core';
import { parseConfig, type DishdownConfig } from './config.ts';
import { FsRecipeStore } from './recipe-store.ts';
import { CookHistoryStore } from './cook-history-store.ts';
import { RecipeEditStore } from './recipe-edit-store.ts';
import { NoteLocks } from './note-locks.ts';
import { SuggestStore } from './suggest-store.ts';
import { ShareStore } from './share-store.ts';
import { AccessTokenStore } from './access-token-store.ts';
import { AttachmentIndex } from './attachments.ts';
import { RecipeIndex, consoleLogger, type Logger, type SyncResult } from './recipe-index.ts';
import { watchFolders, type WatchHandle } from './watcher.ts';
import { openDatabase, transaction } from './db.ts';
import { requestClaims, type RequestClaims } from './op-request.ts';
import { weekRecipePaths } from './shared-pages.ts';
import { GroceryStore } from './grocery-store.ts';
import { PANTRY_FILE, PantryStore, watchPantry, type PantryWatchHandle } from './pantry-store.ts';
import { AISLES_FILE, AisleStore } from './aisle-store.ts';
import { PlanStore } from './plan-store.ts';
import { RecipeRelinker } from './recipe-relink.ts';
import { importFromText, importFromUrl, ImportError, saveImportedImage, type Fetcher, type ImportResult } from './import/import-service.ts';
import { importWithAi, type AiFetch, type AiInput } from './import/ai-import.ts';
import { fetchPublic } from './import/safe-fetch.ts';
import { Authenticator, parseAuthConfig } from './auth.ts';
import { deleteUnusedUploads } from './imported-images.ts';
import { MAPPING_FILE, NUTRITION_DIR, NutritionStore } from './nutrition/nutrition-store.ts';
import { DisplaySettings } from './display-settings.ts';
import { FeatureSettings } from './feature-settings.ts';
import { TrashStore } from './trash-store.ts';

const UPLOAD_CLEANUP_INTERVAL_MS = 6 * 60 * 60 * 1000;

export interface AppState {
	config: DishdownConfig;
	settings: RecipeBoxSettings;
	index: RecipeIndex;
	watcher: WatchHandle | null;
	grocery: GroceryStore;
	/** pantry.md (#33): read by the list, written by the list's pantry ops. */
	pantry: PantryStore;
	/** aisles.md (#137): read by the list, written by "Move to aisle". */
	aisles: AisleStore;
	plan: PlanStore;
	history: CookHistoryStore;
	editor: RecipeEditStore;
	/** Notes in `trash/` (#129): list, restore, delete for good. */
	trash: TrashStore;
	suggest: SuggestStore;
	/** Share links and the public view of a shared recipe. */
	shares: ShareStore;
	/** Access tokens: the calendar feed (and the API, #40). Checked in hooks.server.ts. */
	tokens: AccessTokenStore;
	/** Who may use the app. Checked in hooks.server.ts. */
	auth: Authenticator;
	/** Request ids of the file writes that are queued offline (#136): the pantry page's add. */
	requests: RequestClaims;
	/** Nutrition tables (read lazily), mapping.json and the source order (#44). */
	nutrition: NutritionStore;
	/** Household display settings (#65): the clock format. */
	display: DisplaySettings;
	/** Household feature toggles (#124): own and effective settings. */
	features: FeatureSettings;
	/** Recipe import into the New recipe form (no write). */
	importer: {
		fromUrl(url: string): Promise<ImportResult>;
		fromText(text: string, title: string): ImportResult;
		/** True when DISHDOWN_AI_URL is set (#43). The only AI setting that page data may carry. */
		aiAvailable: boolean;
		/** Reads a photo or a text with the configured AI endpoint; `aiOff` (404) when none is set. */
		withAi(input: AiInput): Promise<ImportResult>;
	};
	/** Stops the watcher and closes the database. */
	close(): void;
}

export interface StartOptions {
	env?: Readonly<Record<string, string | undefined>>;
	cwd?: string;
	watch?: boolean;
	log?: Logger;
	/** SQLite file to open instead of config.dbPath; ":memory:" in tests. */
	database?: string;
	/** Replaces the public-host fetch for import; specs serve pages from loopback with it. */
	fetcher?: Fetcher;
	/** Replaces the fetch of AI import (#43); specs never reach a model server. */
	aiFetch?: AiFetch;
	/** The clock of the share links and of the list's undo; specs move it to pass an expiry. */
	now?: () => Date;
	/** Shipped nutrition tables by id, in place of `SHIPPED_TABLES`; specs pass `{}`. */
	shippedNutrition?: Readonly<Record<string, string>>;
}

/** Builds and fills an index and, unless `watch` is false, starts the watcher. */
export async function startApp(options: StartOptions = {}): Promise<AppState> {
	const log = options.log ?? consoleLogger;
	const config = parseConfig(options.env ?? process.env, options.cwd);
	// A bad auth setting stops the server before it does anything else.
	const auth = new Authenticator(parseAuthConfig(options.env ?? process.env));
	if (auth.mode !== 'none') log.info(`Auth mode: ${auth.mode}.`);
	// New notes sections take the locale's word: "## Notas" in pt-PT (#185).
	const settings: RecipeBoxSettings = { ...DEFAULT_SETTINGS, recipeLocale: config.locale, notesHeading: notesHeadingFor(config.locale) };

	if (!existsSync(config.recipesDir)) {
		log.warn(`No recipes folder at ${config.recipesDir}. The index is empty. Set DISHDOWN_DATA_DIR to the folder that holds recipes/.`);
	}

	const attachments = new AttachmentIndex(config.imagesDir, config.recipesDir);
	const recipeStore = new FsRecipeStore(config.recipesDir);
	const index = new RecipeIndex(recipeStore, settings, attachments, log);
	const started = performance.now();
	const result = await index.sync();
	log.info(
		`Indexed ${index.size} recipes from ${config.recipesDir} in ${Math.round(performance.now() - started)} ms` +
			` (locale ${config.locale}${result.failed.length ? `, ${result.failed.length} failed` : ''}).`
	);

	const watchDirs = [config.recipesDir, config.imagesDir].filter((dir) => existsSync(dir));
	const watcher = options.watch === false ? null : watchFolders(watchDirs, () => index.sync(), { log });
	const db = openDatabase(options.database ?? config.dbPath);
	const locks = new NoteLocks();
	const pantry = new PantryStore(config.dataDir, ingredientParserOptions(settings), config.locale, locks);
	await pantry.reload();
	const aisles = new AisleStore(config.dataDir, ingredientParserOptions(settings), config.locale, locks);
	await aisles.reload();
	// A toggle changes the list's pantry adjustment and what the pages show (#171). The
	// plan store listens to the list too. `grocery` is set below, before any request.
	const features = new FeatureSettings(db, () => grocery.notifyChanged());
	// The household's gram weights come from the nutrition store, built below (#130).
	let densityOverrides = (): readonly GramWeight[] => [];
	// Pantry off (#124): the list is not adjusted by pantry.md.
	const grocery = new GroceryStore(
		db,
		settings,
		index,
		options.now,
		pantry,
		() => densityOverrides(),
		aisles,
		() => features.effective().pantry
	);
	// The nutrition store is built below; until then there are no weights to reload.
	let reloadWeights = async (): Promise<boolean> => false;
	// An edit of pantry.md, aisles.md or nutrition/mapping.json (#166) outside the app
	// (Obsidian, a text editor, a sync tool) applies at once.
	const reloadDataNotes = async (): Promise<void> => {
		const [p, a, w] = await Promise.all([pantry.reload(), aisles.reload(), reloadWeights()]);
		if (p || a || w) grocery.notifyChanged();
	};
	const watchData = options.watch !== false && existsSync(config.dataDir);
	// The data folder is watched without subfolders (the database lives there), so the
	// nutrition folder has its own watch. The folder can appear while the server runs (the
	// first gram weight makes it) or be made again (#184): a `nutrition` event in the data
	// folder opens the watch on the folder as it is now, then reloads.
	const nutritionDir = join(config.dataDir, NUTRITION_DIR);
	let mappingWatcher: PantryWatchHandle | null = null;
	let mappingFolder: string | null = null;
	let closed = false;
	const watchMapping = (): void => {
		if (closed) return;
		const folder = folderIdentity(nutritionDir);
		if (folder === mappingFolder) return;
		mappingWatcher?.close();
		mappingWatcher = folder === null ? null : watchPantry(nutritionDir, reloadDataNotes, { log, files: [MAPPING_FILE] });
		mappingFolder = folder;
	};
	if (watchData) watchMapping();
	const pantryWatcher = watchData
		? watchPantry(
				config.dataDir,
				async () => {
					watchMapping();
					await reloadDataNotes();
				},
				{ log, files: [PANTRY_FILE, AISLES_FILE, NUTRITION_DIR] }
			)
		: null;
	const plan = new PlanStore(db, settings, index, grocery);
	const history = new CookHistoryStore(locks, index, recipeStore, settings, config.dataDir);
	const fetcher = options.fetcher ?? fetchPublic;
	const editor = new RecipeEditStore(locks, index, recipeStore, settings, db, grocery, undefined, (url, title) =>
		saveImportedImage(url, title, config.dataDir, fetcher),
		config.dataDir,
		async () => {
			const [p, a] = await Promise.all([pantry.reload(), aisles.reload()]);
			if (p || a) grocery.notifyChanged();
		}
	);
	const trash = new TrashStore(locks, index, recipeStore, grocery, {
		recipesDir: config.recipesDir,
		trashDir: recipeStore.trashRoot,
		imagesDir: config.imagesDir
	}, log);
	const suggest = new SuggestStore(db, settings, index, plan, pantry, config.locale, () => features.effective().pantry);
	// A plan link (#140) grants the recipes of this week's meals, by the server's date.
	const shares = new ShareStore(db, index, config.locale, options.now, () => weekRecipePaths({ plan }, options.now?.() ?? new Date()));
	const tokens = new AccessTokenStore(db, options.now);
	const nutrition = new NutritionStore({
		dataDir: config.dataDir,
		db,
		locks,
		shipped: options.shippedNutrition,
		// The list shows each item's amount with these weights.
		onWeightsChanged: () => grocery.notifyChanged()
	});
	await nutrition.loadWeights();
	densityOverrides = () => nutrition.densityOverrides();
	reloadWeights = () => nutrition.loadWeights();
	const display = new DisplaySettings(db);
	let referencesChanged = false;
	const relinker = new RecipeRelinker(db, index, (moves) => {
		for (const m of moves) log.info(`Followed a rename outside Dishdown: ${m.from} -> ${m.to}.`);
		// Also after an outside edit of a planned or listed note (#173): titles and slugs
		// come from the index.
		referencesChanged = true;
	});
	// List amounts follow the notes (#187): after a sync that added or changed a note
	// (and at start, for edits made while the server was down), the rows of the listed
	// recipes and the planned meals are computed again. Every listed recipe, not only the
	// changed note: a recipe reference (#36) takes the lines of another note.
	const refreshListRows = (): boolean => {
		try {
			return transaction(db, () => {
				const now = new Date().toISOString();
				const recipes = grocery.refreshRecipeRows();
				const meals = plan.refreshListRows(now);
				if (recipes || meals) grocery.pruneChecks();
				return recipes || meals;
			});
		} catch (e) {
			log.error('Could not update the list from the changed notes.', e);
			return false;
		}
	};
	const afterSync = (result?: SyncResult): void => {
		referencesChanged = false;
		relinker.run(result);
		const refreshed = !result || result.added.length > 0 || result.changed.length > 0 ? refreshListRows() : false;
		// One notice for both. The plan store listens to the list too.
		if (referencesChanged || refreshed) grocery.notifyChanged();
	};
	afterSync();
	const stopRelink = index.onSynced((result) => afterSync(result));

	// "Review in the form" uploads that were never saved (#8): at start, then every 6 h.
	const cleanUploads = async (): Promise<void> => {
		try {
			const deleted = await deleteUnusedUploads({
				dataDir: config.dataDir,
				recipesDir: config.recipesDir,
				trashDir: recipeStore.trashRoot,
				now: Date.now()
			});
			if (deleted.length === 0) return;
			log.info(`Deleted ${deleted.length} unused imported image(s): ${deleted.join(', ')}.`);
			await index.sync(); // the attachment scan forgets the files
		} catch (e) {
			log.error('Could not clean up unused imported images.', e);
		}
	};
	await cleanUploads();
	const uploadTimer = setInterval(() => void cleanUploads(), UPLOAD_CLEANUP_INTERVAL_MS);
	uploadTimer.unref();
	return {
		config,
		settings,
		index,
		watcher,
		grocery,
		pantry,
		aisles,
		plan,
		history,
		editor,
		trash,
		suggest,
		shares,
		tokens,
		auth,
		requests: requestClaims(db),
		nutrition,
		display,
		features,
		importer: {
			fromUrl: (url) => importFromUrl(url, config.locale, fetcher),
			fromText: (text, title) => importFromText(text, title, config.locale),
			aiAvailable: config.ai !== null,
			withAi: async (input) => {
				if (!config.ai) throw new ImportError('aiOff', 'AI import is not set up on this server.', 404);
				return importWithAi(input, config.ai, options.aiFetch);
			}
		},
		close() {
			closed = true;
			watcher?.close();
			pantryWatcher?.close();
			mappingWatcher?.close();
			clearInterval(uploadTimer);
			stopRelink();
			nutrition.close();
			db.close();
		}
	};
}

/**
 * Which folder is at `path` now: null when there is none. A folder that was removed and
 * made again has another inode (or creation time), so its old watch is replaced (#184).
 */
function folderIdentity(path: string): string | null {
	try {
		const stats = statSync(path);
		return stats.isDirectory() ? `${stats.dev}:${stats.ino}:${stats.birthtimeMs}` : null;
	} catch {
		return null;
	}
}

const KEY = Symbol.for('dishdown.app-state');

type GlobalWithState = typeof globalThis & { [KEY]?: Promise<AppState> };

/**
 * Closes the state (watcher, SQLite) when adapter-node has stopped the HTTP server.
 * adapter-node emits `sveltekit:shutdown` on the process after SIGTERM or SIGINT, once
 * every connection has ended or `SHUTDOWN_TIMEOUT` has closed them. Vite dev never emits it.
 */
export function closeOnShutdown(state: Pick<AppState, 'close'>, target: EventEmitter = process): void {
	target.once('sveltekit:shutdown', () => state.close());
}

/** The shared app state, started on first use. A failed start is not cached, so the error repeats. */
export function getApp(): Promise<AppState> {
	const g = globalThis as GlobalWithState;
	if (!g[KEY]) {
		g[KEY] = startApp().then(
			(state) => {
				closeOnShutdown(state);
				return state;
			},
			(e: unknown) => {
				delete g[KEY];
				throw e;
			}
		);
	}
	return g[KEY];
}
