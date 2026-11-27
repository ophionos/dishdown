/**
 * The dated meal plan in SQLite (DESIGN.md §11 step 5).
 *
 * - Meal types are an ordered, editable list. Two defaults are created once,
 *   named for the locale.
 * - Any meal type can carry a time window per day (`plan_window`).
 * - An entry is a recipe or a custom label on a date and meal type, or in the
 *   queue (no date).
 * - Redom: an entry with extra portions gets a leftovers entry on the next day
 *   in the leftovers meal type, or in the queue when that slot is "not at
 *   home". Moving the meal moves its leftovers; removing it removes them.
 * - "Add days to list" writes each planned recipe meal's rows on the shopping
 *   list through the GroceryStore helpers, in this store's transaction. A
 *   meal that is on the list keeps its rows in step: a new scale, Redom or
 *   removal changes them at once. A leftovers entry never adds rows: the Redom
 *   meal's factor already includes them.
 */
import type { DatabaseSync } from 'node:sqlite';
import { addDays, eachDay, mondayOf, redomFactor, type RecipeBoxSettings, type TimeWindow } from '@dishdown/core';
import type { ErrorCode, ErrorParams } from '#lib/error-codes.ts';
import type { PlanData, PlanDay, PlanEntryView, PlanMealType, PlanOp, PlanRecipeOption, PlanSkippedMeal } from '#lib/plan-types.ts';
import type { GroceryStore } from './grocery-store.ts';
import type { IndexedRecipe, RecipeIndex } from './recipe-index.ts';
import { transaction } from './db.ts';
import { claimRequest } from './op-request.ts';

interface EntryRow {
	id: number;
	date: string | null;
	meal_type_id: number | null;
	recipe_path: string | null;
	recipe_title: string | null;
	label: string | null;
	scale: number;
	redom_portions: number | null;
	leftovers_of: number | null;
	position: number;
}

interface WindowRow {
	date: string;
	meal_type_id: number;
	away: number;
	start_min: number | null;
	end_min: number | null;
}

/** A request the store refuses, with a message for the client (HTTP 400 or 404). */
export const RECIPE_FILE_MISSING =
	'The recipe file of this meal is missing (deleted or renamed outside Dishdown). Nothing was changed: its shopping list items cannot be computed again.';

export class PlanOpError extends Error {
	override name = 'PlanOpError';
	constructor(
		readonly code: ErrorCode,
		message: string,
		readonly status: 400 | 404 | 409 = 400,
		readonly params?: ErrorParams
	) {
		super(message);
	}
}

const DEFAULT_MEAL_TYPES: Record<string, string[]> = {
	'pt-PT': ['Almoço', 'Jantar'],
	en: ['Lunch', 'Dinner']
};
const LUNCH_NAMES = /^(lunch|almo[cç]o)$/i;
const SETTING_SEEDED = 'plan.mealTypesSeeded';
const SETTING_LEFTOVERS = 'plan.leftoversMealType';

export type PlanListener = (revision: number) => void;

export class PlanStore {
	private listeners = new Set<PlanListener>();
	/** Starts at the clock, like the GroceryStore's, so it survives a restart. */
	revision = Date.now();

	constructor(
		private readonly db: DatabaseSync,
		private readonly settings: RecipeBoxSettings,
		private readonly index: RecipeIndex,
		private readonly grocery: GroceryStore
	) {
		this.seedMealTypes();
		// A list change can change a meal's "on the list" state (Remove, Clear, or
		// removing an item from the list page). Plan pages must reload then too.
		// After a plan op this notifies twice; clients compare revisions.
		grocery.subscribe(() => this.notifyChanged());
	}

	private get locale(): string {
		return this.settings.recipeLocale;
	}

	subscribe(fn: PlanListener): () => void {
		this.listeners.add(fn);
		return () => this.listeners.delete(fn);
	}

	private notifyChanged(): void {
		this.revision++;
		for (const fn of this.listeners) {
			try {
				fn(this.revision);
			} catch {
				// A broken subscriber must not stop the others.
			}
		}
	}

	/** Creates the default meal types once. Deleting them later does not bring them back. */
	private seedMealTypes(): void {
		if (this.getSetting(SETTING_SEEDED) !== null) return;
		transaction(this.db, () => {
			const count = (this.db.prepare('SELECT COUNT(*) AS n FROM meal_type').get() as { n: number }).n;
			if (count === 0) {
				const names = DEFAULT_MEAL_TYPES[this.locale] ?? DEFAULT_MEAL_TYPES.en!;
				const insert = this.db.prepare('INSERT INTO meal_type (name, position, created_at) VALUES (?, ?, ?)');
				names.forEach((name, i) => insert.run(name, i, new Date().toISOString()));
			}
			this.setSetting(SETTING_SEEDED, '1');
		});
	}

	private getSetting(key: string): string | null {
		const row = this.db.prepare('SELECT value FROM app_setting WHERE key = ?').get(key) as { value: string } | undefined;
		return row?.value ?? null;
	}

	private setSetting(key: string, value: string | null): void {
		if (value === null) this.db.prepare('DELETE FROM app_setting WHERE key = ?').run(key);
		else this.db.prepare('INSERT INTO app_setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, value);
	}

	mealTypes(): PlanMealType[] {
		return this.db.prepare('SELECT id, name FROM meal_type ORDER BY position, id').all() as unknown as PlanMealType[];
	}

	/** The setting if it names a type that exists, else a type named Lunch/Almoço, else the first type. */
	leftoversMealTypeId(): number | null {
		const types = this.mealTypes();
		const set = Number(this.getSetting(SETTING_LEFTOVERS));
		if (types.some((t) => t.id === set)) return set;
		return (types.find((t) => LUNCH_NAMES.test(t.name)) ?? types[0])?.id ?? null;
	}

	/** Recipes for the "Add a meal" picker, sorted by title. */
	recipeOptions(): PlanRecipeOption[] {
		return this.index.all().map((r) => ({ slug: r.slug, title: r.title, totalTime: r.meta.times.total ?? null }));
	}

	/** The week that holds `date` (Monday to Sunday), and the queue. */
	week(date: string): PlanData {
		const from = mondayOf(date);
		const to = addDays(from, 6);
		const rows = this.db
			.prepare('SELECT * FROM plan_entry WHERE (date BETWEEN ? AND ?) OR date IS NULL ORDER BY date, position, id')
			.all(from, to) as unknown as EntryRow[];
		const windows = this.db
			.prepare('SELECT * FROM plan_window WHERE date BETWEEN ? AND ?')
			.all(from, to) as unknown as WindowRow[];
		const views = this.entryViews(rows);

		const days: PlanDay[] = eachDay(from, to).map((d) => ({
			date: d,
			windows: windows.filter((w) => w.date === d).map((w) => ({ mealTypeId: w.meal_type_id, window: toWindow(w) })),
			entries: views.filter((v) => v.date === d)
		}));
		return {
			locale: this.locale,
			from,
			to,
			mealTypes: this.mealTypes(),
			leftoversMealTypeId: this.leftoversMealTypeId(),
			days,
			queue: views.filter((v) => v.date === null),
			revision: this.revision
		};
	}

	private entryViews(rows: EntryRow[]): PlanEntryView[] {
		const onList = new Set(
			(
				this.db
					.prepare("SELECT DISTINCT plan_entry_id AS id FROM grocery_contribution WHERE source_kind = 'plan'")
					.all() as unknown as { id: number }[]
			).map((r) => r.id)
		);
		const sourceOf = (id: number) => this.db.prepare('SELECT * FROM plan_entry WHERE id = ?').get(id) as EntryRow | undefined;
		return rows.map((r) => {
			const recipe = r.recipe_path === null ? null : this.index.byFilePath(r.recipe_path);
			let leftoversOf: PlanEntryView['leftoversOf'] = null;
			if (r.leftovers_of !== null) {
				const src = sourceOf(r.leftovers_of);
				if (src) leftoversOf = { id: src.id, date: src.date, title: this.titleOf(src) };
			}
			return {
				id: r.id,
				date: r.date,
				mealTypeId: r.meal_type_id,
				recipe:
					r.recipe_path === null
						? null
						: {
								path: r.recipe_path,
								title: recipe?.title ?? r.recipe_title ?? r.recipe_path,
								slug: recipe?.slug ?? null,
								totalTime: recipe?.meta.times.total ?? null,
								servings: recipe?.servings ?? null
							},
				label: r.label,
				scale: r.scale,
				redomPortions: r.redom_portions,
				leftoversOf,
				onList: onList.has(r.id)
			};
		});
	}

	private titleOf(row: EntryRow): string {
		if (row.recipe_path === null) return row.label ?? '';
		return this.index.byFilePath(row.recipe_path)?.title ?? row.recipe_title ?? row.recipe_path;
	}

	private entry(id: number): EntryRow {
		const row = this.db.prepare('SELECT * FROM plan_entry WHERE id = ?').get(id) as EntryRow | undefined;
		if (!row) throw new PlanOpError('mealGone', 'That meal is no longer on the plan.', 404);
		return row;
	}

	/** True when a meal type with this id exists. */
	hasMealType(id: number): boolean {
		return this.db.prepare('SELECT 1 FROM meal_type WHERE id = ?').get(id) !== undefined;
	}

	private requireMealType(id: number | null): void {
		if (id === null) return;
		if (!this.db.prepare('SELECT 1 FROM meal_type WHERE id = ?').get(id)) throw new PlanOpError('mealTypeUnknown', 'Unknown meal type.', 404);
	}

	/** The time window of one slot, or null when none is set. */
	window(date: string, mealTypeId: number): TimeWindow | null {
		const row = this.db.prepare('SELECT * FROM plan_window WHERE date = ? AND meal_type_id = ?').get(date, mealTypeId) as
			| WindowRow
			| undefined;
		return row ? toWindow(row) : null;
	}

	private nextPosition(date: string | null, mealTypeId: number | null): number {
		const row = this.db
			.prepare('SELECT MAX(position) AS p FROM plan_entry WHERE date IS ? AND meal_type_id IS ?')
			.get(date, mealTypeId) as { p: number | null };
		return (row.p ?? -1) + 1;
	}

	/** Where a Redom meal's leftovers go: the next day in the leftovers type, or the queue. */
	private leftoversSlot(meal: EntryRow): { date: string | null; mealTypeId: number | null } {
		const type = this.leftoversMealTypeId();
		if (meal.date === null || type === null) return { date: null, mealTypeId: type };
		const next = addDays(meal.date, 1);
		return this.window(next, type)?.kind === 'away' ? { date: null, mealTypeId: type } : { date: next, mealTypeId: type };
	}

	/** The factor of a meal's rows: the note's multiplier, the reader's scale and the Redom factor. */
	private factor(row: EntryRow, recipe: IndexedRecipe): number {
		const multiplier = recipe.multiplier > 0 ? recipe.multiplier : 1;
		return multiplier * row.scale * redomFactor(recipe.servings, row.redom_portions);
	}

	/** Rewrites a meal's rows when it is on the list. Returns true when the list changed. */
	private syncRows(id: number, userId: string | null, now: string): boolean {
		if (!this.grocery.hasEntryRows(id)) return false;
		const row = this.entry(id);
		if (row.recipe_path === null || row.leftovers_of !== null) return this.grocery.deleteEntryRows([id]);
		const recipe = this.index.byFilePath(row.recipe_path);
		// Without the note the rows cannot be computed again. Deleting them would take
		// the meal off the list without a word (bug bash, 2026-11-09), so refuse; the
		// transaction undoes the change to the entry.
		if (!recipe) throw new PlanOpError('planRecipeMissing', RECIPE_FILE_MISSING, 409);
		return this.grocery.writeEntryRows(id, recipe, this.factor(row, recipe), userId, now);
	}

	/**
	 * Applies one operation. Throws PlanOpError for a request it refuses.
	 * Returns the meals that `addToList` left out because their note is missing
	 * (empty for every other operation).
	 */
	apply(op: PlanOp, userId: string | null): PlanSkippedMeal[] {
		const now = new Date().toISOString();
		let listChanged = false;
		const skipped: PlanSkippedMeal[] = [];
		transaction(this.db, () => {
			switch (op.op) {
				case 'addEntry': {
					// Sent before and applied: the answer is the current week.
					if (!claimRequest(this.db, op.requestId)) break;
					this.requireMealType(op.mealTypeId);
					let path: string | null = null;
					let title: string | null = null;
					if (op.slug !== null) {
						const recipe = this.index.bySlug(op.slug);
						if (!recipe) throw new PlanOpError('recipeNotFound', 'Recipe not found.', 404);
						path = recipe.path;
						title = recipe.title;
					}
					this.db
						.prepare(
							`INSERT INTO plan_entry (date, meal_type_id, recipe_path, recipe_title, label, scale, position, created_at, created_by)
							 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
						)
						.run(op.date, op.mealTypeId, path, title, op.label, op.scale, this.nextPosition(op.date, op.mealTypeId), now, userId);
					break;
				}
				case 'moveEntry': {
					const row = this.entry(op.id);
					this.requireMealType(op.mealTypeId);
					this.db
						.prepare('UPDATE plan_entry SET date = ?, meal_type_id = ?, position = ? WHERE id = ?')
						.run(op.date, op.mealTypeId, this.nextPosition(op.date, op.mealTypeId), op.id);
					// A Redom meal takes its leftovers along.
					if (row.redom_portions !== null) {
						const slot = this.leftoversSlot(this.entry(op.id));
						this.db.prepare('UPDATE plan_entry SET date = ?, meal_type_id = ? WHERE leftovers_of = ?').run(slot.date, slot.mealTypeId, op.id);
					}
					break;
				}
				case 'setScale': {
					const row = this.entry(op.id);
					if (row.recipe_path === null) throw new PlanOpError('badRequest', 'Only a recipe meal has a scale.');
					this.db.prepare('UPDATE plan_entry SET scale = ? WHERE id = ?').run(op.scale, op.id);
					listChanged = this.syncRows(op.id, userId, now);
					break;
				}
				case 'removeEntry': {
					this.entry(op.id);
					const leftovers = (
						this.db.prepare('SELECT id FROM plan_entry WHERE leftovers_of = ?').all(op.id) as unknown as { id: number }[]
					).map((r) => r.id);
					// Explicit, not by cascade: the list must notice.
					listChanged = this.grocery.deleteEntryRows([op.id, ...leftovers]);
					this.db.prepare('DELETE FROM plan_entry WHERE leftovers_of = ?').run(op.id);
					this.db.prepare('DELETE FROM plan_entry WHERE id = ?').run(op.id);
					break;
				}
				case 'setRedom': {
					const row = this.entry(op.id);
					if (row.recipe_path === null) throw new PlanOpError('badRequest', 'Only a recipe meal can make leftovers.');
					if (row.leftovers_of !== null) throw new PlanOpError('badRequest', 'Leftovers cannot make leftovers.');
					this.db.prepare('UPDATE plan_entry SET redom_portions = ? WHERE id = ?').run(op.portions, op.id);
					if (op.portions === null) {
						this.db.prepare('DELETE FROM plan_entry WHERE leftovers_of = ?').run(op.id);
					} else if (!this.db.prepare('SELECT 1 FROM plan_entry WHERE leftovers_of = ?').get(op.id)) {
						const slot = this.leftoversSlot(row);
						this.db
							.prepare(
								`INSERT INTO plan_entry (date, meal_type_id, recipe_path, recipe_title, label, scale, leftovers_of, position, created_at, created_by)
								 VALUES (?, ?, ?, ?, NULL, 1, ?, ?, ?, ?)`
							)
							.run(slot.date, slot.mealTypeId, row.recipe_path, row.recipe_title, op.id, this.nextPosition(slot.date, slot.mealTypeId), now, userId);
					}
					listChanged = this.syncRows(op.id, userId, now);
					break;
				}
				case 'setWindow': {
					this.requireMealType(op.mealTypeId);
					const w = op.window;
					if (w === null) {
						this.db.prepare('DELETE FROM plan_window WHERE date = ? AND meal_type_id = ?').run(op.date, op.mealTypeId);
					} else {
						this.db
							.prepare(
								`INSERT INTO plan_window (date, meal_type_id, away, start_min, end_min, updated_at) VALUES (?, ?, ?, ?, ?, ?)
								 ON CONFLICT (date, meal_type_id) DO UPDATE SET away = excluded.away, start_min = excluded.start_min,
								 end_min = excluded.end_min, updated_at = excluded.updated_at`
							)
							.run(op.date, op.mealTypeId, w.kind === 'away' ? 1 : 0, w.kind === 'home' ? w.start : null, w.kind === 'home' ? w.end : null, now);
						// Leftovers in a slot that is now "not at home" go to the queue.
						if (w.kind === 'away') {
							this.db
								.prepare('UPDATE plan_entry SET date = NULL WHERE date = ? AND meal_type_id = ? AND leftovers_of IS NOT NULL')
								.run(op.date, op.mealTypeId);
						}
					}
					break;
				}
				case 'addToList': {
					const rows = this.db
						.prepare(
							'SELECT * FROM plan_entry WHERE date BETWEEN ? AND ? AND recipe_path IS NOT NULL AND leftovers_of IS NULL ORDER BY date, id'
						)
						.all(op.from, op.to) as unknown as EntryRow[];
					for (const row of rows) {
						const recipe = this.index.byFilePath(row.recipe_path!);
						if (!recipe) {
							skipped.push({ date: row.date!, title: row.recipe_title ?? row.recipe_path! });
							continue;
						}
						listChanged = this.grocery.writeEntryRows(row.id, recipe, this.factor(row, recipe), userId, now) || listChanged;
					}
					break;
				}
				case 'addMealType': {
					if (!claimRequest(this.db, op.requestId)) break;
					const p = (this.db.prepare('SELECT MAX(position) AS p FROM meal_type').get() as { p: number | null }).p ?? -1;
					this.db.prepare('INSERT INTO meal_type (name, position, created_at) VALUES (?, ?, ?)').run(op.name, p + 1, now);
					break;
				}
				case 'renameMealType': {
					const r = this.db.prepare('UPDATE meal_type SET name = ? WHERE id = ?').run(op.name, op.id);
					if (Number(r.changes) === 0) throw new PlanOpError('mealTypeUnknown', 'Unknown meal type.', 404);
					break;
				}
				case 'moveMealType': {
					const types = this.mealTypes();
					const i = types.findIndex((t) => t.id === op.id);
					if (i < 0) throw new PlanOpError('mealTypeUnknown', 'Unknown meal type.', 404);
					const j = i + op.offset;
					if (j < 0 || j >= types.length) break;
					[types[i], types[j]] = [types[j]!, types[i]!];
					const set = this.db.prepare('UPDATE meal_type SET position = ? WHERE id = ?');
					types.forEach((t, p) => set.run(p, t.id));
					break;
				}
				case 'removeMealType': {
					this.requireMealType(op.id);
					const used = this.db.prepare('SELECT COUNT(*) AS n FROM plan_entry WHERE meal_type_id = ?').get(op.id) as { n: number };
					if (used.n > 0) {
						throw new PlanOpError(
							'mealTypeInUse',
							`${used.n === 1 ? 'One meal uses' : `${used.n} meals use`} this meal type. Move or remove ${used.n === 1 ? 'it' : 'them'} first.`,
							400,
							{ count: Number(used.n) }
						);
					}
					this.db.prepare('DELETE FROM meal_type WHERE id = ?').run(op.id);
					if (Number(this.getSetting(SETTING_LEFTOVERS)) === op.id) this.setSetting(SETTING_LEFTOVERS, null);
					break;
				}
				case 'setLeftoversMealType':
					this.requireMealType(op.id);
					this.setSetting(SETTING_LEFTOVERS, String(op.id));
					break;
			}
			if (listChanged) this.grocery.pruneChecks();
		});
		this.notifyChanged();
		if (listChanged) this.grocery.notifyChanged();
		return skipped;
	}
}

function toWindow(row: WindowRow): TimeWindow {
	return row.away === 1 || row.start_min === null || row.end_min === null
		? { kind: 'away' }
		: { kind: 'home', start: row.start_min, end: row.end_min };
}
