/**
 * The SQLite database (DESIGN.md §6): `<data>/dishdown.db`, through the
 * built-in `node:sqlite` module, so the image has no native build (§4).
 *
 * The schema version is `PRAGMA user_version`. Each entry in MIGRATIONS moves
 * the database one version up, inside one transaction. Add a new entry for a
 * schema change; never edit one that has shipped.
 */
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const MIGRATIONS: readonly string[] = [
	// 1: the shopping list (§11 step 4). One row per contribution; the list is
	// derived from the rows on every read (core's consolidateGrocery). Check
	// state is per key.
	`
	CREATE TABLE grocery_contribution (
		id INTEGER PRIMARY KEY,
		-- 'recipe' or 'manual'. No CHECK on purpose: SQLite cannot alter one, and
		-- step 5 adds a meal-plan kind that also carries a recipe path. The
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
		-- User id (DESIGN.md §7); NULL in auth mode "none".
		checked_by TEXT,
		checked_at TEXT NOT NULL
	);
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

export function migrate(db: DatabaseSync): void {
	const from = userVersion(db);
	if (from > SCHEMA_VERSION) {
		throw new Error(
			`The database schema is version ${from}, newer than this Dishdown (${SCHEMA_VERSION}). Use a newer release.`
		);
	}
	for (let v = from; v < SCHEMA_VERSION; v++) {
		transaction(db, () => {
			db.exec(MIGRATIONS[v]!);
			db.exec(`PRAGMA user_version = ${v + 1}`);
		});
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
