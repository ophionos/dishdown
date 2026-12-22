/**
 * The shopping list in SQLite.
 *
 * Rows are contributions: what one recipe or one manual entry adds. The list
 * itself is never stored; `list()` derives it with core's consolidateGrocery.
 * Check state is one row per checked key. A check row whose key has no
 * contribution left is deleted, so an item added again later starts
 * unchecked. Adding more of a checked item (a manual entry, or a recipe that
 * did not need it before) unchecks it.
 *
 * Every write runs in one transaction and then notifies the subscribers (the
 * SSE endpoint), so other devices reload the list.
 *
 * Rows have three kinds: 'recipe' (added from a recipe page, one set per
 * recipe), 'manual' (typed) and 'plan' (a planned meal's rows, one set per
 * plan entry, written by the PlanStore through the helpers at the end).
 */
import { randomBytes } from 'node:crypto';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import {
	applyPantry,
	categoryTable,
	consolidateGrocery,
	currentItemKey,
	densityOf,
	ingredientKey,
	ingredientParserOptions,
	nameOfKey,
	parseIngredientLine,
	expandedContributionLines,
	foldForCategory,
	type AisleOverride,
	type Density,
	type DensityOverride,
	type GroceryCheck,
	type GroceryContribution,
	type PantryLine,
	type RecipeBoxSettings
} from '@dishdown/core';
import type { ErrorCode, ErrorParams } from '#lib/error-codes.ts';
import type { GroceryListData, GroceryOp, ListPlanSummary, ListRecipe } from '#lib/grocery-types.ts';
import type { IndexedRecipe, RecipeIndex } from './recipe-index.ts';
import { StatementCache, transaction } from './db.ts';
import { claimRequest } from './op-request.ts';
import { expandedLinesOf } from './recipe-refs.ts';

interface ContributionRow {
	id: number;
	source_kind: 'recipe' | 'manual' | 'plan';
	recipe_path: string | null;
	plan_entry_id: number | null;
	recipe_title: string | null;
	key: string;
	name: string;
	unit: string;
	quantity: number | null;
	scale: number;
	category_override: string | null;
	created_at: string;
	created_by: string | null;
}

interface CheckRow {
	key: string;
	checked_by: string | null;
}

/** A check row with its time, as kept for an undo. */
interface UndoCheck extends CheckRow {
	checked_at: string;
}

/** A "buy anyway" row (#33), as kept for an undo. */
interface UndoBuyAnyway {
	key: string;
	set_at: string;
	set_by: string | null;
}

/** A shop move (#138), as kept for an undo. */
interface UndoShopMove extends UndoBuyAnyway {
	shop: string;
}

/** What a removal deleted. The row ids are kept, so a restored row keeps its place. */
interface RemovedRows {
	rows: ContributionRow[];
	checks: UndoCheck[];
	buyAnyway: UndoBuyAnyway[];
	shops: UndoShopMove[];
}

/** A removal, kept in memory for the undo. */
interface UndoEntry extends RemovedRows {
	expiresAt: number;
}

/** How long the server keeps an undo. The page shows its button for 10 s; this allows a slow answer. */
export const UNDO_TTL_MS = 30_000;
const UNDO_MAX_ENTRIES = 50;
/** How many typed names the list page gets for its suggestions. */
export const FREQUENT_LIMIT = 200;

/** The pantry as the list reads it (#33): the PantryStore, or a fake in specs. */
export interface PantrySource {
	lines(): readonly PantryLine[];
}

/** The household's aisles as the list reads them (#137): the AisleStore, or a fake in specs. */
export interface AisleSource {
	overrides(): readonly AisleOverride[];
	names(): string[];
	/** The shops (#138), the default first. */
	shops(): string[];
	/** An aisle's shop (#138): its tag, else the default; null without shops. */
	shopOf(aisle: string): string | null;
}

/** A request the store refuses, with a message for the client (HTTP 400, 404, 409 or 410). */
export class ListOpError extends Error {
	override name = 'ListOpError';
	constructor(
		readonly code: ErrorCode,
		message: string,
		readonly status: 400 | 404 | 409 | 410 = 400,
		readonly params?: ErrorParams
	) {
		super(message);
	}
}

export type ListListener = (revision: number) => void;

export class GroceryStore {
	private listeners = new Set<ListListener>();
	/** Removals that can still be undone, by id. Lost on a restart. */
	private undos = new Map<string, UndoEntry>();
	/**
	 * Starts at the clock, not 0: a client that kept revision N across a server
	 * restart must not mistake a new N for "nothing changed".
	 */
	revision = Date.now();

	constructor(
		private readonly db: DatabaseSync,
		private readonly settings: RecipeBoxSettings,
		private readonly index: RecipeIndex,
		/** The clock of the undo expiry; specs move it. */
		private readonly clock: () => Date = () => new Date(),
		/** pantry.md (#33), applied when the list is read. None: an empty pantry. */
		private readonly pantry?: PantrySource,
		/** The household's gram weights (#130), read when the list is: they change at run time. */
		private readonly densityOverrides: () => readonly DensityOverride[] = () => [],
		/** aisles.md (#137), applied when the list is read. None: the dictionary's aisles only. */
		private readonly aisles?: AisleSource,
		/** False when the Pantry feature is off (#124): pantry.md is then not applied. */
		private readonly pantryOn: () => boolean = () => true
	) {
		this.statements = new StatementCache(db);
	}

	private readonly statements: StatementCache;

	private stmt(sql: string): StatementSync {
		return this.statements.prepare(sql);
	}

	private get locale(): string {
		return this.settings.recipeLocale;
	}

	/** Calls `fn` after every change. Returns the unsubscribe function. */
	subscribe(fn: ListListener): () => void {
		this.listeners.add(fn);
		return () => this.listeners.delete(fn);
	}

	get subscriberCount(): number {
		return this.listeners.size;
	}

	/** Tells the subscribers that the list changed. Call after the transaction commits. */
	notifyChanged(): void {
		this.revision++;
		for (const fn of this.listeners) {
			try {
				fn(this.revision);
			} catch {
				// A broken subscriber must not stop the others or the write.
			}
		}
	}

	/**
	 * The derived list (#170). It is kept while its inputs are the same: the revision
	 * (every write calls `notifyChanged`), the index generation, the Pantry feature,
	 * and the pantry lines, aisles and gram weights, which their stores replace (a new
	 * array) on each reload. The answer is shared: callers copy it before they add
	 * fields. Inside a transaction (`writeShop`) the list is built from the
	 * uncommitted rows and not kept.
	 */
	list(): GroceryListData {
		if (this.db.isTransaction) return this.build();
		const key: readonly unknown[] = [
			this.revision,
			this.index.generation,
			this.pantryOn(),
			this.pantry?.lines(),
			this.aisles?.overrides(),
			this.aisles?.shops(),
			this.densityOverrides()
		];
		if (!this.cached || key.some((k, i) => k !== this.cached!.key[i])) {
			this.cached = { key, data: Object.freeze(this.build()) };
		}
		return this.cached.data;
	}

	private cached: { key: readonly unknown[]; data: GroceryListData } | null = null;

	/**
	 * The recipe-page entry of one recipe (#170): what `list().recipes` has for
	 * `path`, from that recipe's rows only. Null when the recipe is not on the list.
	 */
	recipeOnList(path: string): ListRecipe | null {
		const rows = this.stmt("SELECT * FROM grocery_contribution WHERE source_kind = 'recipe' AND recipe_path = ? ORDER BY id")
			.all(path) as unknown as ContributionRow[];
		if (rows.length === 0) return null;
		return this.listRecipe(rows[0]!, rows.map((r) => r.key));
	}

	/** The `ListRecipe` of a recipe's rows: `first` is its oldest row. */
	private listRecipe(first: ContributionRow, keys: string[]): ListRecipe {
		const current = this.index.byFilePath(first.recipe_path!);
		const multiplier = current && current.multiplier > 0 ? current.multiplier : 1;
		return {
			path: first.recipe_path!,
			title: current?.title ?? first.recipe_title ?? first.recipe_path!,
			slug: current?.slug ?? null,
			scale: Math.round((first.scale / multiplier) * 1000) / 1000,
			keys
		};
	}

	private build(): GroceryListData {
		const rows = this.stmt('SELECT * FROM grocery_contribution ORDER BY id')
			.all() as unknown as ContributionRow[];
		const checkRows = this.stmt('SELECT key, checked_by FROM grocery_check').all() as unknown as CheckRow[];
		const checks = new Map<string, GroceryCheck>(checkRows.map((c) => [c.key, { checked: true, by: c.checked_by }]));

		const recipes = new Map<string, ListRecipe>();
		const recipeSlugs: Record<string, string> = {};
		const contributions: GroceryContribution[] = rows.map((r) => {
			let source: GroceryContribution['source'] = { kind: 'manual' };
			if (r.source_kind === 'plan' && r.recipe_path !== null) {
				// A planned meal shows as its recipe; the plan summary counts the meals.
				const current = this.index.byFilePath(r.recipe_path);
				if (current) recipeSlugs[r.recipe_path] = current.slug;
				source = { kind: 'recipe', path: r.recipe_path, title: current?.title ?? r.recipe_title ?? r.recipe_path };
			} else if (r.source_kind === 'recipe' && r.recipe_path !== null) {
				const current = this.index.byFilePath(r.recipe_path);
				if (current) recipeSlugs[r.recipe_path] = current.slug;
				const title = current?.title ?? r.recipe_title ?? r.recipe_path;
				source = { kind: 'recipe', path: r.recipe_path, title };
				const entry = recipes.get(r.recipe_path);
				if (entry) entry.keys.push(r.key);
				else recipes.set(r.recipe_path, this.listRecipe(r, [r.key]));
			}
			return {
				id: String(r.id),
				source,
				key: r.key,
				name: r.name,
				unit: r.unit,
				quantity: r.quantity,
				categoryOverride: r.category_override
			};
		});

		// The pantry is applied here, at read time: nothing about it is stored on the list.
		const buyAnyway = new Set(
			(this.stmt('SELECT key FROM grocery_buy_anyway').all() as unknown as { key: string }[]).map((r) => r.key)
		);
		const aisleNames = this.aisles?.names();
		const aisles = aisleNames ?? categoryTable(this.locale).order;
		const shops = this.shops();
		const aisleShops: Record<string, string> = {};
		if (shops.length > 0) for (const a of aisles) aisleShops[a] = this.aisles!.shopOf(a) ?? shops[0]!;
		const moved = this.shopMoves(shops);
		const overrides = this.densityOverrides();
		const items = applyPantry(
			consolidateGrocery(contributions, checks, {
				locale: this.locale,
				aisles: this.aisles?.overrides() ?? [],
				aisleOrder: aisleNames
			}),
			this.pantryOn() ? (this.pantry?.lines() ?? []) : [],
			buyAnyway,
			overrides
		).map((i) => ({ ...i, shop: shops.length === 0 ? null : (moved.get(i.key) ?? aisleShops[i.category] ?? this.aisles!.shopOf(i.category) ?? shops[0]!) }));
		// The density of each item that has one, by item key, for the unit display (#130).
		const densities: Record<string, Density> = {};
		for (const item of items) {
			const density = densityOf(nameOfKey(item.key), overrides);
			if (density) densities[item.key] = density;
		}
		return {
			locale: this.locale,
			items,
			densities,
			recipes: [...recipes.values()].sort((a, b) => a.title.localeCompare(b.title, this.locale)),
			plan: this.planSummary(),
			recipeSlugs,
			aisles,
			shops,
			aisleShops,
			revision: this.revision
		};
	}

	/** The household's shops (#138), the default first; empty without shops. */
	shops(): string[] {
		return this.aisles?.shops() ?? [];
	}

	/** The shop among `shops` that `name` names (case and accents folded), or null. */
	private shopNamed(name: string, shops: readonly string[]): string | null {
		const key = foldForCategory(name);
		return shops.find((s) => foldForCategory(s) === key) ?? null;
	}

	/**
	 * Moves the item of `key` to `shop` (#138), inside the caller's transaction.
	 * The shop its aisle maps to removes the move, so a row is only a real
	 * move. The aisle comes from the derived list, which sees the uncommitted
	 * rows of the transaction. True when a row changed.
	 */
	private writeShop(key: string, shop: string, now: string, userId: string | null): boolean {
		const item = this.list().items.find((i) => i.key === key);
		const aisleShop = item ? (this.aisles?.shopOf(item.category) ?? this.shops()[0] ?? null) : null;
		const r =
			!item || foldForCategory(shop) === foldForCategory(aisleShop ?? '')
				? this.stmt('DELETE FROM grocery_shop WHERE key = ?').run(key)
				: this.stmt(
						`INSERT INTO grocery_shop (key, shop, set_at, set_by) VALUES (?, ?, ?, ?)
						 ON CONFLICT (key) DO UPDATE SET shop = excluded.shop, set_at = excluded.set_at, set_by = excluded.set_by
						 WHERE shop <> excluded.shop`
					)
						.run(key, shop, now, userId);
		return Number(r.changes) > 0;
	}

	/** Key -> the shop an item was moved to (#138). A row naming a shop the household no longer has is ignored. */
	private shopMoves(shops: readonly string[]): Map<string, string> {
		const out = new Map<string, string>();
		if (shops.length === 0) return out;
		for (const r of this.stmt('SELECT key, shop FROM grocery_shop').all() as unknown as { key: string; shop: string }[]) {
			const shop = this.shopNamed(r.shop, shops);
			if (shop) out.set(r.key, shop);
		}
		return out;
	}

	/**
	 * The names typed on the list before, most often first (then the most recent),
	 * for the suggestions of the add field. Not part of `list()`, so the answer of
	 * every check-off stays small.
	 */
	frequentItems(limit = FREQUENT_LIMIT): string[] {
		return (
			this.stmt('SELECT name FROM grocery_history ORDER BY count DESC, last_added DESC, key LIMIT ?')
				.all(limit) as unknown as { name: string }[]
		).map((r) => r.name);
	}

	private planSummary(): ListPlanSummary {
		const row = this.stmt(
				`SELECT COUNT(DISTINCT c.plan_entry_id) AS meals, MIN(p.date) AS first, MAX(p.date) AS last
				 FROM grocery_contribution c JOIN plan_entry p ON p.id = c.plan_entry_id
				 WHERE c.source_kind = 'plan'`
			)
			.get() as { meals: number; first: string | null; last: string | null };
		return { meals: row.meals, from: row.first, to: row.last };
	}

	/**
	 * Applies one operation. Throws ListOpError for a request it refuses.
	 * Returns the id of an undo when a removal deleted rows, else null.
	 */
	apply(sent: GroceryOp, userId: string | null): string | null {
		const op = withCurrentKeys(sent);
		const now = new Date().toISOString();
		let changed = false;
		let snapshot: RemovedRows | null = null;
		let undoId: string | null = null;
		this.pruneUndos();
		// A shop (#138) must be one the household has, before anything is written.
		const wantedShop = op.op === 'setShop' || op.op === 'add' ? op.shop : undefined;
		const shop = wantedShop === undefined ? null : this.shopNamed(wantedShop, this.shops());
		if (wantedShop !== undefined && !shop) throw new ListOpError('unknownShop', `There is no shop named "${wantedShop}".`, 400, { shop: wantedShop });
		transaction(this.db, () => {
			switch (op.op) {
				case 'check': {
					// A check on an item another device removed meanwhile is a no-op, not
					// an error: the answer is the current list, which shows it gone.
					const exists = this.stmt('SELECT 1 FROM grocery_contribution WHERE key = ? LIMIT 1').get(op.key);
					if (!exists) return;
					const r = op.checked
						? this.stmt('INSERT OR IGNORE INTO grocery_check (key, checked_by, checked_at) VALUES (?, ?, ?)')
								.run(op.key, userId, now)
						: this.stmt('DELETE FROM grocery_check WHERE key = ?').run(op.key);
					changed = Number(r.changes) > 0;
					return;
				}
				case 'buyAnyway': {
					// Sets a state, as `check`. A key that is not on the list (any more) is a no-op.
					const exists = this.stmt('SELECT 1 FROM grocery_contribution WHERE key = ? LIMIT 1').get(op.key);
					if (op.on && !exists) return;
					const r = op.on
						? this.stmt('INSERT OR IGNORE INTO grocery_buy_anyway (key, set_at, set_by) VALUES (?, ?, ?)')
								.run(op.key, now, userId)
						: this.stmt('DELETE FROM grocery_buy_anyway WHERE key = ?').run(op.key);
					changed = Number(r.changes) > 0;
					return;
				}
				case 'setShop': {
					// Sets a state, as `buyAnyway`. A key that is not on the list (any more) is a no-op.
					changed = this.writeShop(op.key, shop!, now, userId);
					return;
				}
				case 'checkAll': {
					const r = op.checked
						? this.stmt(
									'INSERT OR IGNORE INTO grocery_check (key, checked_by, checked_at) SELECT DISTINCT key, ?, ? FROM grocery_contribution'
								)
								.run(userId, now)
						: this.stmt('DELETE FROM grocery_check').run();
					changed = Number(r.changes) > 0;
					return;
				}
				case 'add': {
					// Sent before and applied: the answer is the current list.
					if (!claimRequest(this.db, op.requestId)) return;
					const parsed = parseIngredientLine(op.text, ingredientParserOptions(this.settings));
					if (!parsed?.name) throw new ListOpError('itemNameMissing', 'Write an item name, for example "2 kg potatoes".');
					this.stmt(
							`INSERT INTO grocery_contribution (source_kind, key, name, unit, quantity, created_at, created_by)
							 VALUES ('manual', ?, ?, ?, ?, ?, ?)`
						)
						.run(ingredientKey(parsed.name, parsed.unit), parsed.name, parsed.unit, parsed.quantity, now, userId);
					// An item added again after it was checked starts unchecked.
					this.stmt('DELETE FROM grocery_check WHERE key = ?').run(ingredientKey(parsed.name, parsed.unit));
					// The history counts names, not amounts: "2 kg batatas" and "batatas" are one item.
					this.stmt(
							`INSERT INTO grocery_history (key, name, count, last_added) VALUES (?, ?, 1, ?)
							 ON CONFLICT (key) DO UPDATE SET name = excluded.name, count = count + 1, last_added = excluded.last_added`
						)
						.run(ingredientKey(parsed.name, ''), parsed.name, now);
					if (shop) this.writeShop(ingredientKey(parsed.name, parsed.unit), shop, now, userId);
					changed = true;
					return;
				}
				case 'remove': {
					const r = this.removeRows('key = ?', [op.key]);
					snapshot = r.snapshot;
					changed = r.changed;
					break;
				}
				case 'removeChecked': {
					const r = op.keys
						? this.removeRows('key IN (SELECT key FROM grocery_check) AND key IN (SELECT value FROM json_each(?))', [
								JSON.stringify(op.keys)
							])
						: this.removeRows('key IN (SELECT key FROM grocery_check)', []);
					snapshot = r.snapshot;
					changed = r.changed;
					break;
				}
				case 'clear': {
					const r = this.removeRows('1 = 1', []);
					snapshot = r.snapshot;
					changed = r.changed;
					break;
				}
				case 'removePlan': {
					const r = this.removeRows("source_kind = 'plan'", []);
					snapshot = r.snapshot;
					changed = r.changed;
					break;
				}
				case 'removeRecipe': {
					const r = this.removeRows("recipe_path = ? AND source_kind = 'recipe'", [op.path]);
					snapshot = r.snapshot;
					changed = r.changed;
					break;
				}
				case 'undo': {
					// Taken out first: a second undo with the same id is refused.
					const entry = this.undos.get(op.id);
					this.undos.delete(op.id);
					if (!entry || entry.expiresAt <= this.clock().getTime()) {
						throw new ListOpError('undoExpired', 'It is too late to undo this.', 410);
					}
					changed = this.restore(entry);
					return;
				}
				case 'setRecipe': {
					const recipe = this.index.bySlug(op.slug);
					if (!recipe) throw new ListOpError('recipeNotFound', 'Recipe not found.', 404);
					const factor = (recipe.multiplier > 0 ? recipe.multiplier : 1) * op.scale;
					const selected = new Set(op.keys);
					// Recomputed from the index, never taken from the client: the
					// amounts always match the note as it is now.
					const lines = recipeLines(this.index, recipe, factor, this.locale).filter((l) => selected.has(l.key));
					const previous = new Set(
						(
							this.stmt("SELECT key FROM grocery_contribution WHERE recipe_path = ? AND source_kind = 'recipe'")
								.all(recipe.path) as unknown as { key: string }[]
						).map((r) => r.key)
					);
					const before = this.stmt("DELETE FROM grocery_contribution WHERE recipe_path = ? AND source_kind = 'recipe'")
						.run(recipe.path);
					const insert = this.stmt(
						`INSERT INTO grocery_contribution
						 (source_kind, recipe_path, recipe_title, key, name, unit, quantity, scale, created_at, created_by)
						 VALUES ('recipe', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
					);
					const uncheck = this.stmt('DELETE FROM grocery_check WHERE key = ?');
					for (const l of lines) {
						insert.run(recipe.path, recipe.title, l.key, l.name, l.unit, l.quantity, factor, now, userId);
						// A checked item that this recipe now needs too is not done any more.
						if (!previous.has(l.key)) uncheck.run(l.key);
					}
					changed = Number(before.changes) > 0 || lines.length > 0;
					break;
				}
			}
			this.pruneChecks();
			if (snapshot && snapshot.rows.length > 0) {
				// Only the states that the prune just dropped: a key that other rows
				// keep on the list keeps its check, "buy anyway" and shop.
				const listed = this.listedKeys();
				const dropped = (row: { key: string }): boolean => !listed.has(row.key);
				undoId = this.keepUndo({
					rows: snapshot.rows,
					checks: snapshot.checks.filter(dropped),
					buyAnyway: snapshot.buyAnyway.filter(dropped),
					shops: snapshot.shops.filter(dropped)
				});
			}
		});
		if (changed) this.notifyChanged();
		return undoId;
	}

	/**
	 * Deletes the rows that match `where` and reads them first, with the check,
	 * "buy anyway" and shop rows of their keys, for the undo. Runs inside the caller's transaction.
	 */
	private removeRows(
		where: string,
		params: string[]
	): { changed: boolean; snapshot: RemovedRows } {
		// `where` is one of five fixed strings, so the statement cache stays small.
		const rows = this.stmt(`SELECT * FROM grocery_contribution WHERE ${where} ORDER BY id`).all(
			...params
		) as unknown as ContributionRow[];
		const ofRemoved = `WHERE key IN (SELECT key FROM grocery_contribution WHERE ${where})`;
		const checks = this.stmt(`SELECT key, checked_by, checked_at FROM grocery_check ${ofRemoved}`).all(
			...params
		) as unknown as UndoCheck[];
		const buyAnyway = this.stmt(`SELECT key, set_at, set_by FROM grocery_buy_anyway ${ofRemoved}`).all(
			...params
		) as unknown as UndoBuyAnyway[];
		const shops = this.stmt(`SELECT key, shop, set_at, set_by FROM grocery_shop ${ofRemoved}`).all(
			...params
		) as unknown as UndoShopMove[];
		const r = this.stmt(`DELETE FROM grocery_contribution WHERE ${where}`).run(...params);
		return { changed: Number(r.changes) > 0, snapshot: { rows, checks, buyAnyway, shops } };
	}

	private listedKeys(): Set<string> {
		return new Set(
			(this.stmt('SELECT DISTINCT key FROM grocery_contribution').all() as unknown as { key: string }[]).map((r) => r.key)
		);
	}

	private keepUndo(entry: Omit<UndoEntry, 'expiresAt'>): string {
		const id = randomBytes(9).toString('base64url');
		this.undos.set(id, { ...entry, expiresAt: this.clock().getTime() + UNDO_TTL_MS });
		// The oldest go first (a Map keeps insertion order).
		while (this.undos.size > UNDO_MAX_ENTRIES) this.undos.delete(this.undos.keys().next().value as string);
		return id;
	}

	private pruneUndos(): void {
		const t = this.clock().getTime();
		for (const [id, e] of this.undos) if (e.expiresAt <= t) this.undos.delete(id);
	}

	/** Puts a removal's rows back as they were. A plan row whose entry is gone stays out. */
	private restore(entry: UndoEntry): boolean {
		const insert = this.stmt(
			`INSERT INTO grocery_contribution
			 (id, source_kind, recipe_path, plan_entry_id, recipe_title, key, name, unit, quantity, scale, category_override, created_at, created_by)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
		);
		const idTaken = this.stmt('SELECT 1 FROM grocery_contribution WHERE id = ?');
		const entryExists = this.stmt('SELECT 1 FROM plan_entry WHERE id = ?');
		// #195: the same recipe or meal can be back on the list since the removal. A line it
		// has there again is not added a second time. By key, not by recipe: after the removal
		// of one item, the recipe's other rows never left.
		const recipeHas = this.stmt("SELECT 1 FROM grocery_contribution WHERE source_kind = 'recipe' AND recipe_path = ? AND key = ?");
		const entryHas = this.stmt("SELECT 1 FROM grocery_contribution WHERE source_kind = 'plan' AND plan_entry_id = ? AND key = ?");
		const isBack = (r: UndoEntry['rows'][number]): boolean =>
			(r.source_kind === 'recipe' && recipeHas.get(r.recipe_path, r.key) !== undefined) ||
			(r.source_kind === 'plan' && entryHas.get(r.plan_entry_id, r.key) !== undefined);
		const missing = entry.rows.filter((r) => !isBack(r));
		const listedBefore = this.listedKeys();
		const restoredKeys = new Set<string>();
		for (const r of missing) {
			if (r.source_kind === 'plan' && (r.plan_entry_id === null || entryExists.get(r.plan_entry_id) === undefined)) continue;
			// The old id keeps the order of the rows; a new row that took it meanwhile
			// sends this one to the end (null: SQLite picks the id).
			insert.run(
				idTaken.get(r.id) === undefined ? r.id : null,
				r.source_kind,
				r.recipe_path,
				r.plan_entry_id,
				r.recipe_title,
				r.key,
				r.name,
				r.unit,
				r.quantity,
				r.scale,
				r.category_override,
				r.created_at,
				r.created_by
			);
			restoredKeys.add(r.key);
		}
		// A check comes back only with a row of its key.
		const putCheck = this.stmt('INSERT OR IGNORE INTO grocery_check (key, checked_by, checked_at) VALUES (?, ?, ?)');
		for (const c of entry.checks) if (restoredKeys.has(c.key)) putCheck.run(c.key, c.checked_by, c.checked_at);
		// #199: "buy anyway" and the shop come back too, but not for a key that is on the list
		// again. "Off" and "the aisle's own shop" are the absence of a row, so a choice made
		// since the removal cannot be told from no choice: the item stays as it is now.
		const returned = (r: { key: string }): boolean => restoredKeys.has(r.key) && !listedBefore.has(r.key);
		const putBuyAnyway = this.stmt('INSERT OR IGNORE INTO grocery_buy_anyway (key, set_at, set_by) VALUES (?, ?, ?)');
		for (const b of entry.buyAnyway) if (returned(b)) putBuyAnyway.run(b.key, b.set_at, b.set_by);
		const putShop = this.stmt('INSERT OR IGNORE INTO grocery_shop (key, shop, set_at, set_by) VALUES (?, ?, ?, ?)');
		for (const m of entry.shops) if (returned(m)) putShop.run(m.key, m.shop, m.set_at, m.set_by);
		return restoredKeys.size > 0;
	}

	// Helpers for the PlanStore. They run inside the caller's transaction (they
	// open none: transactions do not nest). After the commit the caller calls
	// notifyChanged() when one of them returned true.

	/** Deletes check rows and "buy anyway" rows (#33) of keys that left the list. */
	pruneChecks(): void {
		this.stmt('DELETE FROM grocery_check WHERE key NOT IN (SELECT key FROM grocery_contribution)').run();
		this.stmt('DELETE FROM grocery_buy_anyway WHERE key NOT IN (SELECT key FROM grocery_contribution)').run();
		this.stmt('DELETE FROM grocery_shop WHERE key NOT IN (SELECT key FROM grocery_contribution)').run();
	}

	/** Does this plan entry have rows on the list? */
	hasEntryRows(entryId: number): boolean {
		return this.stmt('SELECT 1 FROM grocery_contribution WHERE plan_entry_id = ? LIMIT 1').get(entryId) !== undefined;
	}

	/**
	 * Replaces a plan entry's rows with every ingredient line of the recipe at
	 * `factor` (the multiplier, the reader's scale and the Redom factor). A key
	 * the entry did not have before starts unchecked. Returns true on a change.
	 */
	writeEntryRows(entryId: number, recipe: IndexedRecipe, factor: number, userId: string | null, now: string): boolean {
		const previous = new Set(
			(
				this.stmt('SELECT key FROM grocery_contribution WHERE plan_entry_id = ?').all(entryId) as unknown as {
					key: string;
				}[]
			).map((r) => r.key)
		);
		const before = this.stmt('DELETE FROM grocery_contribution WHERE plan_entry_id = ?').run(entryId);
		const insert = this.stmt(
			`INSERT INTO grocery_contribution
			 (source_kind, plan_entry_id, recipe_path, recipe_title, key, name, unit, quantity, scale, created_at, created_by)
			 VALUES ('plan', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
		);
		const uncheck = this.stmt('DELETE FROM grocery_check WHERE key = ?');
		const lines = recipeLines(this.index, recipe, factor, this.locale);
		for (const l of lines) {
			insert.run(entryId, recipe.path, recipe.title, l.key, l.name, l.unit, l.quantity, factor, now, userId);
			if (!previous.has(l.key)) uncheck.run(l.key);
		}
		return Number(before.changes) > 0 || lines.length > 0;
	}

	/**
	 * #187: computes the rows of every recipe on the list again from its note as it is
	 * now, at the factor of its rows and for the keys the reader selected. A selected line
	 * whose key changed leaves; a line the edit added is not added. A recipe whose note
	 * is gone keeps its rows. Only a recipe whose rows differ is written, with its first
	 * row's time and author. No key is new, so no check is dropped here: the caller
	 * prunes the checks of keys that left. Inside the caller's transaction. Returns true
	 * on a change.
	 */
	refreshRecipeRows(): boolean {
		const rows = this.stmt("SELECT * FROM grocery_contribution WHERE source_kind = 'recipe' AND recipe_path IS NOT NULL ORDER BY id")
			.all() as unknown as ContributionRow[];
		const byPath = new Map<string, ContributionRow[]>();
		for (const r of rows) {
			const list = byPath.get(r.recipe_path!);
			if (list) list.push(r);
			else byPath.set(r.recipe_path!, [r]);
		}
		const remove = this.stmt("DELETE FROM grocery_contribution WHERE recipe_path = ? AND source_kind = 'recipe'");
		const insert = this.stmt(
			`INSERT INTO grocery_contribution
			 (source_kind, recipe_path, recipe_title, key, name, unit, quantity, scale, created_at, created_by)
			 VALUES ('recipe', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
		);
		let changed = false;
		for (const [path, current] of byPath) {
			const recipe = this.index.byFilePath(path);
			if (!recipe) continue;
			const first = current[0]!;
			const selected = new Set(current.map((r) => r.key));
			const lines = recipeLines(this.index, recipe, first.scale, this.locale).filter((l) => selected.has(l.key));
			if (sameRows(current, lines, recipe.title)) continue;
			remove.run(path);
			for (const l of lines) insert.run(path, recipe.title, l.key, l.name, l.unit, l.quantity, first.scale, first.created_at, first.created_by);
			changed = true;
		}
		return changed;
	}

	/**
	 * #187: rewrites a plan entry's rows (`writeEntryRows`) when the note as it is now
	 * gives other rows at `factor`. Keeps the author of its rows. Inside the caller's
	 * transaction. Returns true on a change.
	 */
	refreshEntryRows(entryId: number, recipe: IndexedRecipe, factor: number, now: string): boolean {
		const current = this.stmt('SELECT * FROM grocery_contribution WHERE plan_entry_id = ? ORDER BY id').all(entryId) as unknown as ContributionRow[];
		if (current.length === 0) return false;
		if (current.every((r) => r.scale === factor) && sameRows(current, recipeLines(this.index, recipe, factor, this.locale), recipe.title)) {
			return false;
		}
		return this.writeEntryRows(entryId, recipe, factor, current[0]!.created_by, now);
	}

	/** Deletes the rows of these plan entries. Returns true when a row went. */
	deleteEntryRows(entryIds: readonly number[]): boolean {
		const del = this.stmt('DELETE FROM grocery_contribution WHERE plan_entry_id = ?');
		let changes = 0;
		for (const id of entryIds) changes += Number(del.run(id).changes);
		return changes > 0;
	}
}

/**
 * The op with the keys of today (#130). A page loaded before the update, or an
 * op queued offline, can still send a key with the unit as written ("arroz|kg").
 */
function withCurrentKeys(op: GroceryOp): GroceryOp {
	if ('key' in op) return { ...op, key: currentItemKey(op.key) };
	if ((op.op === 'setRecipe' || op.op === 'removeChecked') && op.keys) return { ...op, keys: [...new Set(op.keys.map((k) => currentItemKey(k)))] };
	return op;
}

/** True when `rows` hold exactly `lines` (in any order) under `title` (#187). */
function sameRows(
	rows: readonly ContributionRow[],
	lines: readonly { key: string; name: string; unit: string; quantity: number | null }[],
	title: string
): boolean {
	if (rows.length !== lines.length || rows.some((r) => r.recipe_title !== title)) return false;
	const sig = (l: { key: string; name: string; unit: string; quantity: number | null }) => JSON.stringify([l.key, l.name, l.unit, l.quantity]);
	const a = rows.map(sig).sort();
	const b = lines.map(sig).sort();
	return a.every((s, i) => s === b[i]);
}

/** The lines a recipe adds to the list; a recipe reference (#36) is expanded into the linked recipe's lines. */
export function recipeLines(index: RecipeIndex, recipe: IndexedRecipe, factor: number, locale: string) {
	return expandedContributionLines(expandedLinesOf(index, recipe), factor, { locale });
}
