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
import type { DatabaseSync } from 'node:sqlite';
import {
	consolidateGrocery,
	ingredientKey,
	ingredientParserOptions,
	parseIngredientLine,
	recipeContributionLines,
	type GroceryCheck,
	type GroceryContribution,
	type RecipeBoxSettings
} from '@dishdown/core';
import type { ErrorCode, ErrorParams } from '#lib/error-codes.ts';
import type { GroceryListData, ListOp, ListPlanSummary, ListRecipe } from '#lib/grocery-types.ts';
import type { IndexedRecipe, RecipeIndex } from './recipe-index.ts';
import { transaction } from './db.ts';
import { claimRequest } from './op-request.ts';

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
}

interface CheckRow {
	key: string;
	checked_by: string | null;
}

/** A request the store refuses, with a message for the client (HTTP 400 or 404). */
export class ListOpError extends Error {
	override name = 'ListOpError';
	constructor(
		readonly code: ErrorCode,
		message: string,
		readonly status: 400 | 404 = 400,
		readonly params?: ErrorParams
	) {
		super(message);
	}
}

export type ListListener = (revision: number) => void;

export class GroceryStore {
	private listeners = new Set<ListListener>();
	/**
	 * Starts at the clock, not 0: a client that kept revision N across a server
	 * restart must not mistake a new N for "nothing changed".
	 */
	revision = Date.now();

	constructor(
		private readonly db: DatabaseSync,
		private readonly settings: RecipeBoxSettings,
		private readonly index: RecipeIndex
	) {}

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

	list(): GroceryListData {
		const rows = this.db
			.prepare('SELECT * FROM grocery_contribution ORDER BY id')
			.all() as unknown as ContributionRow[];
		const checkRows = this.db.prepare('SELECT key, checked_by FROM grocery_check').all() as unknown as CheckRow[];
		const checks = new Map<string, GroceryCheck>(checkRows.map((c) => [c.key, { checked: true, by: c.checked_by }]));

		const recipes = new Map<string, ListRecipe>();
		const contributions: GroceryContribution[] = rows.map((r) => {
			let source: GroceryContribution['source'] = { kind: 'manual' };
			if (r.source_kind === 'plan' && r.recipe_path !== null) {
				// A planned meal shows as its recipe; the plan summary counts the meals.
				const current = this.index.byFilePath(r.recipe_path);
				source = { kind: 'recipe', path: r.recipe_path, title: current?.title ?? r.recipe_title ?? r.recipe_path };
			} else if (r.source_kind === 'recipe' && r.recipe_path !== null) {
				const current = this.index.byFilePath(r.recipe_path);
				const title = current?.title ?? r.recipe_title ?? r.recipe_path;
				source = { kind: 'recipe', path: r.recipe_path, title };
				const entry = recipes.get(r.recipe_path);
				if (entry) entry.keys.push(r.key);
				else {
					const multiplier = current && current.multiplier > 0 ? current.multiplier : 1;
					recipes.set(r.recipe_path, {
						path: r.recipe_path,
						title,
						slug: current?.slug ?? null,
						scale: Math.round((r.scale / multiplier) * 1000) / 1000,
						keys: [r.key]
					});
				}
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

		return {
			locale: this.locale,
			items: consolidateGrocery(contributions, checks, { locale: this.locale }),
			recipes: [...recipes.values()].sort((a, b) => a.title.localeCompare(b.title, this.locale)),
			plan: this.planSummary(),
			revision: this.revision
		};
	}

	private planSummary(): ListPlanSummary {
		const row = this.db
			.prepare(
				`SELECT COUNT(DISTINCT c.plan_entry_id) AS meals, MIN(p.date) AS first, MAX(p.date) AS last
				 FROM grocery_contribution c JOIN plan_entry p ON p.id = c.plan_entry_id
				 WHERE c.source_kind = 'plan'`
			)
			.get() as { meals: number; first: string | null; last: string | null };
		return { meals: row.meals, from: row.first, to: row.last };
	}

	/** Applies one operation. Throws ListOpError for a request it refuses. */
	apply(op: ListOp, userId: string | null): void {
		const now = new Date().toISOString();
		let changed = false;
		transaction(this.db, () => {
			switch (op.op) {
				case 'check': {
					// A check on an item another device removed meanwhile is a no-op, not
					// an error: the answer is the current list, which shows it gone.
					const exists = this.db.prepare('SELECT 1 FROM grocery_contribution WHERE key = ? LIMIT 1').get(op.key);
					if (!exists) return;
					const r = op.checked
						? this.db
								.prepare('INSERT OR IGNORE INTO grocery_check (key, checked_by, checked_at) VALUES (?, ?, ?)')
								.run(op.key, userId, now)
						: this.db.prepare('DELETE FROM grocery_check WHERE key = ?').run(op.key);
					changed = Number(r.changes) > 0;
					return;
				}
				case 'checkAll': {
					const r = op.checked
						? this.db
								.prepare(
									'INSERT OR IGNORE INTO grocery_check (key, checked_by, checked_at) SELECT DISTINCT key, ?, ? FROM grocery_contribution'
								)
								.run(userId, now)
						: this.db.prepare('DELETE FROM grocery_check').run();
					changed = Number(r.changes) > 0;
					return;
				}
				case 'add': {
					// Sent before and applied: the answer is the current list.
					if (!claimRequest(this.db, op.requestId)) return;
					const parsed = parseIngredientLine(op.text, ingredientParserOptions(this.settings));
					if (!parsed?.name) throw new ListOpError('itemNameMissing', 'Write an item name, for example "2 kg batatas".');
					this.db
						.prepare(
							`INSERT INTO grocery_contribution (source_kind, key, name, unit, quantity, created_at, created_by)
							 VALUES ('manual', ?, ?, ?, ?, ?, ?)`
						)
						.run(ingredientKey(parsed.name, parsed.unit), parsed.name, parsed.unit, parsed.quantity, now, userId);
					// An item added again after it was checked starts unchecked.
					this.db.prepare('DELETE FROM grocery_check WHERE key = ?').run(ingredientKey(parsed.name, parsed.unit));
					changed = true;
					return;
				}
				case 'remove': {
					const r = this.db.prepare('DELETE FROM grocery_contribution WHERE key = ?').run(op.key);
					changed = Number(r.changes) > 0;
					break;
				}
				case 'removeChecked': {
					const r = this.db
						.prepare('DELETE FROM grocery_contribution WHERE key IN (SELECT key FROM grocery_check)')
						.run();
					changed = Number(r.changes) > 0;
					break;
				}
				case 'clear': {
					const r = this.db.prepare('DELETE FROM grocery_contribution').run();
					changed = Number(r.changes) > 0;
					break;
				}
				case 'removePlan': {
					const r = this.db.prepare("DELETE FROM grocery_contribution WHERE source_kind = 'plan'").run();
					changed = Number(r.changes) > 0;
					break;
				}
				case 'removeRecipe': {
					const r = this.db
						.prepare("DELETE FROM grocery_contribution WHERE recipe_path = ? AND source_kind = 'recipe'")
						.run(op.path);
					changed = Number(r.changes) > 0;
					break;
				}
				case 'setRecipe': {
					const recipe = this.index.bySlug(op.slug);
					if (!recipe) throw new ListOpError('recipeNotFound', 'Recipe not found.', 404);
					const factor = (recipe.multiplier > 0 ? recipe.multiplier : 1) * op.scale;
					const selected = new Set(op.keys);
					// Recomputed from the index, never taken from the client: the
					// amounts always match the note as it is now.
					const lines = recipeLines(recipe, factor, this.locale).filter((l) => selected.has(l.key));
					const previous = new Set(
						(
							this.db
								.prepare("SELECT key FROM grocery_contribution WHERE recipe_path = ? AND source_kind = 'recipe'")
								.all(recipe.path) as unknown as { key: string }[]
						).map((r) => r.key)
					);
					const before = this.db
						.prepare("DELETE FROM grocery_contribution WHERE recipe_path = ? AND source_kind = 'recipe'")
						.run(recipe.path);
					const insert = this.db.prepare(
						`INSERT INTO grocery_contribution
						 (source_kind, recipe_path, recipe_title, key, name, unit, quantity, scale, created_at, created_by)
						 VALUES ('recipe', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
					);
					const uncheck = this.db.prepare('DELETE FROM grocery_check WHERE key = ?');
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
		});
		if (changed) this.notifyChanged();
	}

	// Helpers for the PlanStore. They run inside the caller's transaction (they
	// open none: transactions do not nest). After the commit the caller calls
	// notifyChanged() when one of them returned true.

	/** Deletes check rows of keys that left the list. */
	pruneChecks(): void {
		this.db.prepare('DELETE FROM grocery_check WHERE key NOT IN (SELECT key FROM grocery_contribution)').run();
	}

	/** Does this plan entry have rows on the list? */
	hasEntryRows(entryId: number): boolean {
		return this.db.prepare('SELECT 1 FROM grocery_contribution WHERE plan_entry_id = ? LIMIT 1').get(entryId) !== undefined;
	}

	/**
	 * Replaces a plan entry's rows with every ingredient line of the recipe at
	 * `factor` (the multiplier, the reader's scale and the Redom factor). A key
	 * the entry did not have before starts unchecked. Returns true on a change.
	 */
	writeEntryRows(entryId: number, recipe: IndexedRecipe, factor: number, userId: string | null, now: string): boolean {
		const previous = new Set(
			(
				this.db.prepare('SELECT key FROM grocery_contribution WHERE plan_entry_id = ?').all(entryId) as unknown as {
					key: string;
				}[]
			).map((r) => r.key)
		);
		const before = this.db.prepare('DELETE FROM grocery_contribution WHERE plan_entry_id = ?').run(entryId);
		const insert = this.db.prepare(
			`INSERT INTO grocery_contribution
			 (source_kind, plan_entry_id, recipe_path, recipe_title, key, name, unit, quantity, scale, created_at, created_by)
			 VALUES ('plan', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
		);
		const uncheck = this.db.prepare('DELETE FROM grocery_check WHERE key = ?');
		const lines = recipeLines(recipe, factor, this.locale);
		for (const l of lines) {
			insert.run(entryId, recipe.path, recipe.title, l.key, l.name, l.unit, l.quantity, factor, now, userId);
			if (!previous.has(l.key)) uncheck.run(l.key);
		}
		return Number(before.changes) > 0 || lines.length > 0;
	}

	/** Deletes the rows of these plan entries. Returns true when a row went. */
	deleteEntryRows(entryIds: readonly number[]): boolean {
		const del = this.db.prepare('DELETE FROM grocery_contribution WHERE plan_entry_id = ?');
		let changes = 0;
		for (const id of entryIds) changes += Number(del.run(id).changes);
		return changes > 0;
	}
}

function recipeLines(recipe: IndexedRecipe, factor: number, locale: string) {
	return recipeContributionLines(
		recipe.ingredientGroups.flatMap((g) => g.lines.map((l) => l.parsed)),
		factor,
		{ locale }
	);
}
