/**
 * The SQLite database: `<data>/dishdown.db`, through the
 * built-in `node:sqlite` module, so the image has no native build.
 *
 * The schema version is `PRAGMA user_version`. Each entry in MIGRATIONS moves
 * the database one version up, inside one transaction. Add a new entry for a
 * schema change; never edit one that has shipped.
 */
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';

const MIGRATIONS: readonly string[] = [
	// 1: the shopping list. One row per contribution; the list is
	// derived from the rows on every read (core's consolidateGrocery). Check
	// state is per key.
	`
	CREATE TABLE grocery_contribution (
		id INTEGER PRIMARY KEY,
		-- 'recipe', 'manual' or 'plan' (migration 2). No CHECK on purpose: SQLite cannot alter one, and
		-- the meal plan adds a kind that also carries a recipe path. The
		-- GroceryStore is the only writer and validates the kinds.
		source_kind TEXT NOT NULL,
		-- Recipe path relative to the recipes folder, and its title when added.
		recipe_path TEXT,
		recipe_title TEXT,
		key TEXT NOT NULL,
		name TEXT NOT NULL,
		unit TEXT NOT NULL DEFAULT '',
		-- Already scaled. NULL for a line without an amount ("sal q.b.").
		quantity REAL,
		-- The factor the recipe was added at (multiplier x reader's scale).
		scale REAL NOT NULL DEFAULT 1,
		category_override TEXT,
		created_at TEXT NOT NULL,
		created_by TEXT
	);
	CREATE INDEX grocery_contribution_key ON grocery_contribution (key);
	CREATE INDEX grocery_contribution_recipe ON grocery_contribution (recipe_path);

	-- A row means the key is checked off. Unchecking deletes the row.
	CREATE TABLE grocery_check (
		key TEXT PRIMARY KEY,
		-- User id; NULL in auth mode "none".
		checked_by TEXT,
		checked_at TEXT NOT NULL
	);
	`,
	// 2: the dated meal plan. Meal types are configurable; any
	// type can carry a time window per day; an entry with no date is in the
	// queue. A planned meal's rows on the shopping list point at its entry.
	`
	CREATE TABLE app_setting (
		key TEXT PRIMARY KEY,
		value TEXT NOT NULL
	);

	CREATE TABLE meal_type (
		id INTEGER PRIMARY KEY,
		name TEXT NOT NULL,
		position INTEGER NOT NULL,
		created_at TEXT NOT NULL
	);

	-- No row: no window set. away = 1: the meal is not at home that day.
	CREATE TABLE plan_window (
		date TEXT NOT NULL,
		meal_type_id INTEGER NOT NULL REFERENCES meal_type (id) ON DELETE CASCADE,
		away INTEGER NOT NULL DEFAULT 0,
		start_min INTEGER,
		end_min INTEGER,
		updated_at TEXT NOT NULL,
		PRIMARY KEY (date, meal_type_id)
	);

	CREATE TABLE plan_entry (
		id INTEGER PRIMARY KEY,
		-- YYYY-MM-DD, or NULL for the unscheduled queue.
		date TEXT,
		meal_type_id INTEGER REFERENCES meal_type (id),
		-- A recipe (path relative to the recipes folder, title when planned), or
		-- only a label for a custom meal ("Pizza fora").
		recipe_path TEXT,
		recipe_title TEXT,
		label TEXT,
		-- The reader's scale, without the note's multiplier.
		scale REAL NOT NULL DEFAULT 1,
		-- Redom: extra portions cooked for leftovers. NULL: no Redom.
		redom_portions REAL,
		-- Set on the leftovers entry of a Redom meal. It adds nothing to the list.
		leftovers_of INTEGER REFERENCES plan_entry (id) ON DELETE CASCADE,
		position INTEGER NOT NULL DEFAULT 0,
		created_at TEXT NOT NULL,
		created_by TEXT
	);
	CREATE INDEX plan_entry_date ON plan_entry (date);
	CREATE INDEX plan_entry_leftovers ON plan_entry (leftovers_of);

	-- The PlanStore deletes these rows itself (so the list revision changes);
	-- the cascade is only a backstop.
	ALTER TABLE grocery_contribution ADD COLUMN plan_entry_id INTEGER REFERENCES plan_entry (id) ON DELETE CASCADE;
	CREATE INDEX grocery_contribution_plan ON grocery_contribution (plan_entry_id);
	`,
	// 3: the suggester's named modes, as in the plugin: filters
	// and scoring rules, kept as JSON (core's FieldFilter[] and ScoringRule[]).
	// The built-in modes are seeded once by the SuggestStore.
	`
	CREATE TABLE suggester_mode (
		id TEXT PRIMARY KEY,
		name TEXT NOT NULL,
		position INTEGER NOT NULL,
		is_builtin INTEGER NOT NULL DEFAULT 0,
		-- At most one row has is_default = 1; the SuggestStore keeps it so.
		is_default INTEGER NOT NULL DEFAULT 0,
		filters TEXT NOT NULL DEFAULT '[]',
		rules TEXT NOT NULL DEFAULT '[]',
		updated_at TEXT NOT NULL
	);
	`,
	// 4: the last known content hash of each note that the plan or the list
	// refers to, so a rename outside Dishdown can be followed (RecipeRelinker).
	`
	CREATE TABLE recipe_ref (
		path TEXT PRIMARY KEY,
		hash TEXT NOT NULL
	);
	`,
	// 5: share links. `/s/<token>` is a public page of one recipe.
	// Revoke deletes the row. The columns recipe_path and recipe_title have the
	// names that a rename rewrites in the plan and the list tables.
	`
	CREATE TABLE share_link (
		-- 128 random bits as base64url.
		token TEXT PRIMARY KEY,
		recipe_path TEXT NOT NULL,
		recipe_title TEXT NOT NULL,
		created_at TEXT NOT NULL,
		created_by TEXT,
		-- ISO timestamp in UTC, or NULL for a link that never expires.
		expires_at TEXT
	);
	CREATE INDEX share_link_recipe ON share_link (recipe_path);
	`,
	// 6: the request ids of the ops that are not idempotent (list add, plan
	// addEntry and addMealType), so a retry after a client timeout is not
	// applied twice (op-request.ts). Rows older than REQUEST_KEEP_MS are deleted.
	`
	CREATE TABLE op_request (
		id TEXT PRIMARY KEY,
		-- ISO timestamp in UTC.
		at TEXT NOT NULL
	);
	CREATE INDEX op_request_at ON op_request (at);
	`,
	// 7: Redom leftovers go to the first free slot of a meal type that takes
	// leftovers (#31). Every type takes them by default; the old setting that
	// named one leftovers type is dropped.
	`
	ALTER TABLE meal_type ADD COLUMN takes_leftovers INTEGER NOT NULL DEFAULT 1;
	DELETE FROM app_setting WHERE key = 'plan.leftoversMealType';
	`,
	// 8: the items typed on the shopping list, for the suggestions of the add
	// field (#35). One row per name (the grocery key without a unit), one history
	// for the household. A removal from the list keeps the row.
	`
	CREATE TABLE grocery_history (
		key TEXT PRIMARY KEY,
		-- The name as it was typed the last time.
		name TEXT NOT NULL,
		count INTEGER NOT NULL,
		-- ISO timestamp in UTC.
		last_added TEXT NOT NULL
	);
	`,
	// 9: access tokens (#34, #40). One table, a scope per token: 'plan:feed'
	// (the token is in the calendar feed's address) or 'api' (a Bearer token).
	// Every token is found by its SHA-256; a feed token is also kept plain so
	// the address can be shown again. Revoke deletes the row.
	`
	CREATE TABLE access_token (
		id INTEGER PRIMARY KEY,
		name TEXT NOT NULL,
		scope TEXT NOT NULL,
		-- SHA-256 of the token, hex.
		token_hash TEXT NOT NULL UNIQUE,
		-- The token itself for 'plan:feed', NULL for 'api'.
		token TEXT,
		created_at TEXT NOT NULL,
		created_by TEXT
	);
	`,
	// 10: "buy anyway" (#33). A list item that pantry.md covers stays in its
	// aisle while its grocery key is here. Pruned with the check-offs when the
	// key leaves the list; a change to pantry.md does not reset it.
	`
	CREATE TABLE grocery_buy_anyway (
		key TEXT PRIMARY KEY,
		set_at TEXT NOT NULL,
		set_by TEXT
	);
	`,
	// 11: a default time window per meal type (#64), in minutes after midnight.
	// Both NULL: no default. A day's own plan_window row overrides it; a day
	// without one uses it. A default is always a home window, never "away".
	`
	ALTER TABLE meal_type ADD COLUMN default_start INTEGER;
	ALTER TABLE meal_type ADD COLUMN default_end INTEGER;
	`,
	// 12: an item moved to another shop (#138). The item's shop is otherwise
	// the shop of its aisle (aisles.md). Pruned with the check-offs when the
	// key leaves the list.
	`
	CREATE TABLE grocery_shop (
		key TEXT PRIMARY KEY,
		shop TEXT NOT NULL,
		set_at TEXT NOT NULL,
		set_by TEXT
	);
	`,
	// 13: one key per item for any unit of its mass or volume (#130). The key's
	// unit part becomes core's mergeUnit: "g" for mass, "ml" for volume except
	// the spoons. The lists are core's MASS_G and VOLUME_ML as of this
	// migration. A key ends in "|" and the lowercased unit (ingredientKey). The
	// check-offs, "buy anyway" rows and shop moves of a changed key reset once.
	`
	UPDATE grocery_contribution SET key = substr(key, 1, length(key) - length(unit)) || 'g'
	 WHERE lower(unit) IN ('mg', 'kg', 'oz', 'lb')
	   AND substr(key, length(key) - length(unit)) = '|' || lower(unit);
	UPDATE grocery_contribution SET key = substr(key, 1, length(key) - length(unit)) || 'ml'
	 WHERE lower(unit) IN ('cl', 'dl', 'l', 'cup', 'chávena', 'fl oz', 'pt', 'qt', 'gal')
	   AND substr(key, length(key) - length(unit)) = '|' || lower(unit);
	DELETE FROM grocery_check WHERE key NOT IN (SELECT key FROM grocery_contribution);
	DELETE FROM grocery_buy_anyway WHERE key NOT IN (SELECT key FROM grocery_contribution);
	DELETE FROM grocery_shop WHERE key NOT IN (SELECT key FROM grocery_contribution);
	`,
	// 14: read or read-and-write API tokens (#125). 1: the token may change data
	// through /api/v1/ and /mcp; 0: it only reads. Tokens from before this
	// migration keep what they could do (1). A 'plan:feed' token is written 0.
	`
	ALTER TABLE access_token ADD COLUMN can_write INTEGER NOT NULL DEFAULT 1;
	`,
	// 15: share links of the shopping list and of the week's plan (#140). A
	// link has a kind: 'recipe' (recipe_path and recipe_title set, as before),
	// 'list' (shop: one shop, or NULL for all shops) or 'plan' (a rolling
	// "this week"). label: an optional name, recorded as the user of a
	// check-off made through a list link. SQLite cannot drop NOT NULL, so the
	// table is copied; the tokens and their expiry stay.
	`
	CREATE TABLE share_link_v15 (
		token TEXT PRIMARY KEY,
		kind TEXT NOT NULL DEFAULT 'recipe' CHECK (kind IN ('recipe', 'list', 'plan')),
		recipe_path TEXT,
		recipe_title TEXT,
		shop TEXT,
		label TEXT,
		created_at TEXT NOT NULL,
		created_by TEXT,
		expires_at TEXT,
		CHECK ((kind = 'recipe') = (recipe_path IS NOT NULL AND recipe_title IS NOT NULL)),
		CHECK (kind = 'list' OR shop IS NULL)
	);
	INSERT INTO share_link_v15 (token, kind, recipe_path, recipe_title, created_at, created_by, expires_at)
		SELECT token, 'recipe', recipe_path, recipe_title, created_at, created_by, expires_at FROM share_link;
	DROP TABLE share_link;
	ALTER TABLE share_link_v15 RENAME TO share_link;
	CREATE INDEX share_link_recipe ON share_link (recipe_path);
	CREATE INDEX share_link_kind ON share_link (kind);
	`
];

export const SCHEMA_VERSION = MIGRATIONS.length;

/**
 * Opens (and creates) the database and brings its schema up to date. Pass
 * ":memory:" for a throwaway database in tests.
 */
export function openDatabase(path: string): DatabaseSync {
	if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
	const db = new DatabaseSync(path);
	db.exec('PRAGMA busy_timeout = 5000');
	if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
	db.exec('PRAGMA foreign_keys = ON');
	migrate(db);
	return db;
}

function userVersion(db: DatabaseSync): number {
	const row = db.prepare('PRAGMA user_version').get() as { user_version: number } | undefined;
	return row?.user_version ?? 0;
}

export function migrate(db: DatabaseSync, target: number = SCHEMA_VERSION): void {
	const from = userVersion(db);
	if (from > SCHEMA_VERSION) {
		throw new Error(
			`The database schema is version ${from}, newer than this Dishdown (${SCHEMA_VERSION}). Use a newer release.`
		);
	}
	// `target` below the latest is for specs that build an old database.
	for (let v = from; v < Math.min(target, SCHEMA_VERSION); v++) {
		transaction(db, () => {
			db.exec(MIGRATIONS[v]!);
			db.exec(`PRAGMA user_version = ${v + 1}`);
		});
	}
}

/**
 * Prepared statements by SQL text, for one database. A `StatementSync` can be
 * run again and again, also inside a transaction. Use it for a fixed set of
 * SQL strings, never for text built from user input.
 */
export class StatementCache {
	private readonly statements = new Map<string, StatementSync>();

	constructor(private readonly db: DatabaseSync) {}

	prepare(sql: string): StatementSync {
		let statement = this.statements.get(sql);
		if (!statement) {
			statement = this.db.prepare(sql);
			this.statements.set(sql, statement);
		}
		return statement;
	}
}

/** Runs `fn` in one transaction: all of its writes, or none. */
export function transaction<T>(db: DatabaseSync, fn: () => T): T {
	db.exec('BEGIN IMMEDIATE');
	try {
		const result = fn();
		db.exec('COMMIT');
		return result;
	} catch (e) {
		if (db.isTransaction) db.exec('ROLLBACK');
		throw e;
	}
}
