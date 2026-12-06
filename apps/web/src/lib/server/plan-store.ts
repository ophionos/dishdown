/**
 * The dated meal plan in SQLite.
 *
 * - Meal types are an ordered, editable list. Two defaults are created once,
 *   named for the locale.
 * - Any meal type can carry a time window per day (`plan_window`), and a
 *   default window (#64) for every day without its own. Every read that
 *   answers windows (week, range, window) applies the default, marked
 *   `inherited`, so the plan, suggestions, the feed and the API agree.
 * - An entry is a recipe or a custom label on a date and meal type, or in the
 *   queue (no date).
 * - Redom: an entry with extra portions gets a leftovers entry in the first
 *   free slot after it, up to the end of the next day, in a meal type that
 *   takes leftovers; else in the queue. A free slot has no entry and is not
 *   "not at home". Moving the meal places its leftovers again; so does a
 *   "not at home" on their slot. Removing the meal removes them.
 * - "Copy this week to..." (#111) adds the dated meals of one week to another
 *   week, on the same weekday and meal type, after the meals it has. Windows,
 *   the queue and leftovers entries are not copied; each copied Redom meal gets
 *   its leftovers placed again by the rule above. Nothing goes on the list.
 * - "Add days to list" writes each planned recipe meal's rows on the shopping
 *   list through the GroceryStore helpers, in this store's transaction. A
 *   meal that is on the list keeps its rows in step: a new scale, Redom or
 *   removal changes them at once. A leftovers entry never adds rows: the Redom
 *   meal's factor already includes them.
 */
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { addDays, eachDay, mealFactor, mondayOf, readSavedNutrition, type RecipeBoxSettings, type TimeWindow } from '@dishdown/core';
import type { ErrorCode, ErrorParams } from '#lib/error-codes.ts';
import type {
	PlanData,
	PlanDay,
	PlanEntryView,
	PlanMealType,
	PlanOp,
	PlanRecipeOption,
	PlanSkippedMeal,
	PlanWindowView
} from '#lib/plan-types.ts';
import type { GroceryStore } from './grocery-store.ts';
import type { IndexedRecipe, RecipeIndex } from './recipe-index.ts';
import { StatementCache, transaction } from './db.ts';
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
const SETTING_SEEDED = 'plan.mealTypesSeeded';
const QUEUE_SLOT = { date: null, mealTypeId: null } as const;

export type PlanListener = (revision: number) => void;

export class PlanStore {
	private listeners = new Set<PlanListener>();
	/** Starts at the clock, like the GroceryStore's, so it survives a restart. */
	revision = Date.now();

	private readonly statements: StatementCache;

	private stmt(sql: string): StatementSync {
		return this.statements.prepare(sql);
	}

	constructor(
		private readonly db: DatabaseSync,
		private readonly settings: RecipeBoxSettings,
		private readonly index: RecipeIndex,
		private readonly grocery: GroceryStore
	) {
		this.statements = new StatementCache(db);
		this.seedMealTypes();
		// A list change can change a meal's "on the list" state (Remove, Clear, or
		// removing an item from the list page). Plan pages must reload then too.
		// After a plan op this notifies twice; clients compare revisions.
		grocery.subscribe(() => this.notifyChanged());
	}

	get locale(): string {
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
			const count = (this.stmt('SELECT COUNT(*) AS n FROM meal_type').get() as { n: number }).n;
			if (count === 0) {
				const names = DEFAULT_MEAL_TYPES[this.locale] ?? DEFAULT_MEAL_TYPES.en!;
				const insert = this.stmt('INSERT INTO meal_type (name, position, created_at) VALUES (?, ?, ?)');
				names.forEach((name, i) => insert.run(name, i, new Date().toISOString()));
			}
			this.setSetting(SETTING_SEEDED, '1');
		});
	}

	private getSetting(key: string): string | null {
		const row = this.stmt('SELECT value FROM app_setting WHERE key = ?').get(key) as { value: string } | undefined;
		return row?.value ?? null;
	}

	private setSetting(key: string, value: string | null): void {
		if (value === null) this.stmt('DELETE FROM app_setting WHERE key = ?').run(key);
		else this.stmt('INSERT INTO app_setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, value);
	}

	mealTypes(): PlanMealType[] {
		const rows = this.stmt('SELECT id, name, takes_leftovers, default_start, default_end FROM meal_type ORDER BY position, id')
			.all() as unknown as {
			id: number;
			name: string;
			takes_leftovers: number;
			default_start: number | null;
			default_end: number | null;
		}[];
		return rows.map((r) => ({
			id: r.id,
			name: r.name,
			takesLeftovers: r.takes_leftovers === 1,
			defaultWindow:
				r.default_start === null || r.default_end === null ? null : { kind: 'home', start: r.default_start, end: r.default_end }
		}));
	}

	/**
	 * The windows of these days: each day's own rows, and the meal type's
	 * default (marked `inherited`) for a (day, meal type) without one. `slots`
	 * limits the defaults to those pairs; without it every day gets them.
	 */
	private effectiveWindows(
		own: WindowRow[],
		mealTypes: PlanMealType[],
		days: string[],
		slots?: Set<string>
	): (PlanWindowView & { date: string })[] {
		const out: (PlanWindowView & { date: string })[] = own.map((w) => ({ date: w.date, mealTypeId: w.meal_type_id, window: toWindow(w) }));
		const hasOwn = new Set(own.map((w) => `${w.date}|${w.meal_type_id}`));
		for (const date of days) {
			for (const mt of mealTypes) {
				const key = `${date}|${mt.id}`;
				if (mt.defaultWindow === null || hasOwn.has(key) || (slots && !slots.has(key))) continue;
				out.push({ date, mealTypeId: mt.id, window: mt.defaultWindow, inherited: true });
			}
		}
		return out;
	}

	/** Recipes for the "Add a meal" picker, sorted by title. */
	recipeOptions(): PlanRecipeOption[] {
		return this.index.all().map((r) => ({ slug: r.slug, title: r.title, totalTime: r.meta.times.total ?? null }));
	}

	/** The week that holds `date` (Monday to Sunday), and the queue. */
	week(date: string): PlanData {
		const from = mondayOf(date);
		const to = addDays(from, 6);
		const rows = this.stmt('SELECT * FROM plan_entry WHERE (date BETWEEN ? AND ?) OR date IS NULL ORDER BY date, position, id')
			.all(from, to) as unknown as EntryRow[];
		const windows = this.stmt('SELECT * FROM plan_window WHERE date BETWEEN ? AND ?')
			.all(from, to) as unknown as WindowRow[];
		const views = this.entryViews(rows);
		const mealTypes = this.mealTypes();
		const dates = eachDay(from, to);
		const effective = this.effectiveWindows(windows, mealTypes, dates);

		const days: PlanDay[] = dates.map((d) => ({
			date: d,
			windows: effective.filter((w) => w.date === d).map(({ date: _, ...w }) => w),
			entries: views.filter((v) => v.date === d)
		}));
		return {
			locale: this.locale,
			from,
			to,
			mealTypes,
			days,
			queue: views.filter((v) => v.date === null),
			revision: this.revision
		};
	}

	/** The dated meals from `from` on, with the windows of those days, for the calendar feed (#34). */
	since(from: string): { mealTypes: PlanMealType[]; entries: PlanEntryView[]; windows: (PlanWindowView & { date: string })[] } {
		return this.range(from, '9999-12-31');
	}

	/** The dated meals from `from` to `to` (both included), with the windows of those days, for the API (#40). */
	range(from: string, to: string): { mealTypes: PlanMealType[]; entries: PlanEntryView[]; windows: (PlanWindowView & { date: string })[] } {
		const rows = this.stmt('SELECT * FROM plan_entry WHERE date BETWEEN ? AND ? ORDER BY date, position, id')
			.all(from, to) as unknown as EntryRow[];
		const windows = this.stmt('SELECT * FROM plan_window WHERE date BETWEEN ? AND ?').all(from, to) as unknown as WindowRow[];
		const mealTypes = this.mealTypes();
		// The range can be open-ended (the feed): defaults only for the slots that have meals.
		const slots = new Set(rows.filter((r) => r.meal_type_id !== null).map((r) => `${r.date}|${r.meal_type_id}`));
		const dates = [...new Set(rows.map((r) => r.date!))];
		return {
			mealTypes,
			entries: this.entryViews(rows),
			windows: this.effectiveWindows(windows, mealTypes, dates, slots)
		};
	}

	private entryViews(rows: EntryRow[]): PlanEntryView[] {
		const onList = new Set(
			(
				this.stmt("SELECT DISTINCT plan_entry_id AS id FROM grocery_contribution WHERE source_kind = 'plan'")
					.all() as unknown as { id: number }[]
			).map((r) => r.id)
		);
		const sourceOf = (id: number) => this.stmt('SELECT * FROM plan_entry WHERE id = ?').get(id) as EntryRow | undefined;
		return rows.map((r) => {
			const recipe = r.recipe_path === null ? null : this.index.byFilePath(r.recipe_path);
			let leftoversOf: PlanEntryView['leftoversOf'] = null;
			let label = r.label;
			if (r.leftovers_of !== null) {
				const src = sourceOf(r.leftovers_of);
				if (src) {
					leftoversOf = { id: src.id, date: src.date, title: this.titleOf(src) };
					// The leftovers of a custom meal follow its current label (#68).
					if (src.recipe_path === null) label = src.label;
				}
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
								servings: recipe?.servings ?? null,
								multiplier: recipe && recipe.multiplier > 0 ? recipe.multiplier : 1,
								nutrition: recipe ? readSavedNutrition(recipe.frontmatter, this.settings) : null
							},
				label,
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
		const row = this.stmt('SELECT * FROM plan_entry WHERE id = ?').get(id) as EntryRow | undefined;
		if (!row) throw new PlanOpError('mealGone', 'That meal is no longer on the plan.', 404);
		return row;
	}

	/** One entry (dated or in the queue) by id, or null. For the API (#125). */
	entryView(id: number): PlanEntryView | null {
		const row = this.stmt('SELECT * FROM plan_entry WHERE id = ?').get(id) as EntryRow | undefined;
		return row ? this.entryViews([row])[0]! : null;
	}

	/** True when a meal type with this id exists. */
	hasMealType(id: number): boolean {
		return this.stmt('SELECT 1 FROM meal_type WHERE id = ?').get(id) !== undefined;
	}

	/** Writes or clears one window. Opens no transaction: the caller's op transaction covers it. */
	private writeWindow(date: string, mealTypeId: number, w: TimeWindow | null, now: string): void {
		if (w === null) {
			this.stmt('DELETE FROM plan_window WHERE date = ? AND meal_type_id = ?').run(date, mealTypeId);
			return;
		}
		this.stmt(
				`INSERT INTO plan_window (date, meal_type_id, away, start_min, end_min, updated_at) VALUES (?, ?, ?, ?, ?, ?)
				 ON CONFLICT (date, meal_type_id) DO UPDATE SET away = excluded.away, start_min = excluded.start_min,
				 end_min = excluded.end_min, updated_at = excluded.updated_at`
			)
			.run(date, mealTypeId, w.kind === 'away' ? 1 : 0, w.kind === 'home' ? w.start : null, w.kind === 'home' ? w.end : null, now);
		// Leftovers in a slot that is now "not at home" are placed again.
		if (w.kind === 'away') {
			const meals = this.stmt('SELECT leftovers_of AS id FROM plan_entry WHERE date = ? AND meal_type_id = ? AND leftovers_of IS NOT NULL')
				.all(date, mealTypeId) as unknown as { id: number }[];
			for (const m of meals) this.placeLeftovers(m.id);
		}
	}

	private requireMealType(id: number | null): void {
		if (id === null) return;
		if (!this.stmt('SELECT 1 FROM meal_type WHERE id = ?').get(id)) throw new PlanOpError('mealTypeUnknown', 'Unknown meal type.', 404);
	}

	/**
	 * The time window of one slot: its own, else the meal type's default, else null.
	 * A caller that looks at many slots passes `types` (from `mealTypes()`) once.
	 */
	window(date: string, mealTypeId: number, types?: readonly PlanMealType[]): TimeWindow | null {
		const row = this.stmt('SELECT * FROM plan_window WHERE date = ? AND meal_type_id = ?').get(date, mealTypeId) as
			| WindowRow
			| undefined;
		if (row) return toWindow(row);
		return (types ?? this.mealTypes()).find((t) => t.id === mealTypeId)?.defaultWindow ?? null;
	}

	private nextPosition(date: string | null, mealTypeId: number | null): number {
		const row = this.stmt('SELECT MAX(position) AS p FROM plan_entry WHERE date IS ? AND meal_type_id IS ?')
			.get(date, mealTypeId) as { p: number | null };
		return (row.p ?? -1) + 1;
	}

	/**
	 * Where a Redom meal's leftovers go: the first free slot after the meal (the
	 * later meal types of its day, then every type of the next day) in a type that
	 * takes leftovers, else the queue. A free slot has no entry other than
	 * `leftoversId` and is not "not at home". A meal without a type ("Other")
	 * looks only at the next day.
	 */
	private leftoversSlot(meal: EntryRow, leftoversId: number | null): { date: string | null; mealTypeId: number | null } {
		if (meal.date === null) return QUEUE_SLOT;
		const types = this.mealTypes();
		const own = meal.meal_type_id === null ? -1 : types.findIndex((t) => t.id === meal.meal_type_id);
		const next = addDays(meal.date, 1);
		const candidates = [
			...(own < 0 ? [] : types.slice(own + 1)).map((t) => ({ date: meal.date!, type: t })),
			...types.map((t) => ({ date: next, type: t }))
		];
		const taken = this.stmt('SELECT 1 FROM plan_entry WHERE date = ? AND meal_type_id = ? AND id IS NOT ? LIMIT 1');
		for (const { date, type } of candidates) {
			if (!type.takesLeftovers) continue;
			if (this.window(date, type.id, types)?.kind === 'away') continue;
			if (taken.get(date, type.id, leftoversId)) continue;
			return { date, mealTypeId: type.id };
		}
		return QUEUE_SLOT;
	}

	/** Places a meal's leftovers entry again with `leftoversSlot`. */
	private placeLeftovers(mealId: number): void {
		const leftovers = this.stmt('SELECT id FROM plan_entry WHERE leftovers_of = ?').get(mealId) as { id: number } | undefined;
		if (!leftovers) return;
		const slot = this.leftoversSlot(this.entry(mealId), leftovers.id);
		this.stmt('UPDATE plan_entry SET date = ?, meal_type_id = ?, position = ? WHERE id = ?')
			.run(slot.date, slot.mealTypeId, this.nextPosition(slot.date, slot.mealTypeId), leftovers.id);
	}

	/**
	 * Sets a meal's Redom portions (null: none), adds or removes its leftovers entry and
	 * rewrites its list rows. Inside an op's transaction. Returns true when the list changed.
	 */
	private writeRedom(row: EntryRow, portions: number | null, userId: string | null, now: string): boolean {
		this.stmt('UPDATE plan_entry SET redom_portions = ? WHERE id = ?').run(portions, row.id);
		if (portions === null) {
			this.stmt('DELETE FROM plan_entry WHERE leftovers_of = ?').run(row.id);
		} else if (!this.stmt('SELECT 1 FROM plan_entry WHERE leftovers_of = ?').get(row.id)) {
			this.insertLeftovers(row, now, userId);
		}
		return this.syncRows(row.id, userId, now);
	}

	/** Inserts the leftovers entry of a Redom meal, in the slot `leftoversSlot` picks. */
	private insertLeftovers(meal: EntryRow, now: string, userId: string | null): void {
		const slot = this.leftoversSlot(meal, null);
		this.stmt(
				`INSERT INTO plan_entry (date, meal_type_id, recipe_path, recipe_title, label, scale, leftovers_of, position, created_at, created_by)
				 VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`
			)
			.run(slot.date, slot.mealTypeId, meal.recipe_path, meal.recipe_title, meal.label, meal.id, this.nextPosition(slot.date, slot.mealTypeId), now, userId);
	}

	/** The factor of a meal's rows: the note's multiplier and the reader's scale, plus the Redom's extra portions, which stay absolute. */
	private factor(row: EntryRow, recipe: IndexedRecipe): number {
		return mealFactor(recipe.multiplier, row.scale, recipe.servings, row.redom_portions);
	}

	/**
	 * #187: computes the rows of every planned meal on the list again from its note, with
	 * every line, as `addToList` does. A meal whose note is gone keeps its rows. Inside the
	 * caller's transaction; the caller prunes the checks and notifies. Returns true when the
	 * list changed.
	 */
	refreshListRows(now: string): boolean {
		const ids = this.stmt("SELECT DISTINCT plan_entry_id AS id FROM grocery_contribution WHERE source_kind = 'plan' AND plan_entry_id IS NOT NULL")
			.all() as unknown as { id: number }[];
		let changed = false;
		for (const { id } of ids) {
			const row = this.stmt('SELECT * FROM plan_entry WHERE id = ?').get(id) as EntryRow | undefined;
			if (!row || row.recipe_path === null || row.leftovers_of !== null) continue;
			const recipe = this.index.byFilePath(row.recipe_path);
			if (!recipe) continue;
			changed = this.grocery.refreshEntryRows(id, recipe, this.factor(row, recipe), now) || changed;
		}
		return changed;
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
	 * (empty for every other operation), and the id of the entry that an
	 * applied `addEntry` inserted (null for every other operation, and for an
	 * `addEntry` that a request id replay skipped).
	 */
	apply(
		op: PlanOp,
		userId: string | null,
		/** Server only (the API, #169): Redom portions for an `addEntry`, set in the same transaction. */
		options: { redomPortions?: number } = {}
	): { skipped: PlanSkippedMeal[]; entryId: number | null } {
		const now = new Date().toISOString();
		let listChanged = false;
		let entryId: number | null = null;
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
					const inserted = this.stmt(
							`INSERT INTO plan_entry (date, meal_type_id, recipe_path, recipe_title, label, scale, position, created_at, created_by)
							 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
						)
						.run(op.date, op.mealTypeId, path, title, op.label, op.scale, this.nextPosition(op.date, op.mealTypeId), now, userId);
					entryId = Number(inserted.lastInsertRowid);
					if (options.redomPortions !== undefined) {
						if (path === null) throw new PlanOpError('badRequest', 'Only a recipe meal has Redom portions.');
						listChanged = this.writeRedom(this.entry(entryId), options.redomPortions, userId, now);
					}
					break;
				}
				case 'moveEntry': {
					const row = this.entry(op.id);
					this.requireMealType(op.mealTypeId);
					this.stmt('UPDATE plan_entry SET date = ?, meal_type_id = ?, position = ? WHERE id = ?')
						.run(op.date, op.mealTypeId, this.nextPosition(op.date, op.mealTypeId), op.id);
					// The list's plan summary shows the dates of the meals on it (#170).
					listChanged = this.stmt('SELECT 1 FROM grocery_contribution WHERE plan_entry_id = ? LIMIT 1').get(op.id) !== undefined;
					// A Redom meal takes its leftovers along.
					if (row.redom_portions !== null) this.placeLeftovers(op.id);
					break;
				}
				case 'setScale': {
					const row = this.entry(op.id);
					if (row.recipe_path === null) throw new PlanOpError('badRequest', 'Only a recipe meal has a scale.');
					this.stmt('UPDATE plan_entry SET scale = ? WHERE id = ?').run(op.scale, op.id);
					listChanged = this.syncRows(op.id, userId, now);
					break;
				}
				case 'removeEntry': {
					this.entry(op.id);
					const leftovers = (
						this.stmt('SELECT id FROM plan_entry WHERE leftovers_of = ?').all(op.id) as unknown as { id: number }[]
					).map((r) => r.id);
					// Explicit, not by cascade: the list must notice.
					listChanged = this.grocery.deleteEntryRows([op.id, ...leftovers]);
					this.stmt('DELETE FROM plan_entry WHERE leftovers_of = ?').run(op.id);
					this.stmt('DELETE FROM plan_entry WHERE id = ?').run(op.id);
					break;
				}
				case 'setRedom': {
					const row = this.entry(op.id);
					if (row.leftovers_of !== null) throw new PlanOpError('badRequest', 'Leftovers cannot make leftovers.');
					listChanged = this.writeRedom(row, op.portions, userId, now);
					break;
				}
				case 'setWindow': {
					this.requireMealType(op.mealTypeId);
					this.writeWindow(op.date, op.mealTypeId, op.window, now);
					break;
				}
				case 'setWindows': {
					this.requireMealType(op.mealTypeId);
					for (const date of op.dates) this.writeWindow(date, op.mealTypeId, op.window, now);
					break;
				}
				case 'addToList': {
					const rows = this.stmt(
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
				case 'copyWeek': {
					// Sent before and applied: the answer is the current week.
					if (!claimRequest(this.db, op.requestId)) break;
					const source = this.stmt(
							`SELECT e.* FROM plan_entry e LEFT JOIN meal_type m ON m.id = e.meal_type_id
							 WHERE e.date BETWEEN ? AND ? AND e.leftovers_of IS NULL
							 ORDER BY e.date, COALESCE(m.position, 2147483647), e.position, e.id`
						)
						.all(op.from, addDays(op.from, 6)) as unknown as EntryRow[];
					const insert = this.stmt(
						`INSERT INTO plan_entry (date, meal_type_id, recipe_path, recipe_title, label, scale, redom_portions, position, created_at, created_by)
						 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
					);
					const copies: number[] = [];
					for (const row of source) {
						const date = addDays(op.to, daysBetween(op.from, row.date!));
						const r = insert.run(
							date,
							row.meal_type_id,
							row.recipe_path,
							row.recipe_title,
							row.label,
							row.scale,
							row.redom_portions,
							this.nextPosition(date, row.meal_type_id),
							now,
							userId
						);
						if (row.redom_portions !== null) copies.push(Number(r.lastInsertRowid));
					}
					// Leftovers last, in date order, so each sees the slots the copies took.
					for (const id of copies) this.insertLeftovers(this.entry(id), now, userId);
					break;
				}
				case 'addMealType': {
					if (!claimRequest(this.db, op.requestId)) break;
					const p = (this.stmt('SELECT MAX(position) AS p FROM meal_type').get() as { p: number | null }).p ?? -1;
					this.stmt('INSERT INTO meal_type (name, position, created_at) VALUES (?, ?, ?)').run(op.name, p + 1, now);
					break;
				}
				case 'renameMealType': {
					const r = this.stmt('UPDATE meal_type SET name = ? WHERE id = ?').run(op.name, op.id);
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
					const set = this.stmt('UPDATE meal_type SET position = ? WHERE id = ?');
					types.forEach((t, p) => set.run(p, t.id));
					break;
				}
				case 'removeMealType': {
					this.requireMealType(op.id);
					const used = this.stmt('SELECT COUNT(*) AS n FROM plan_entry WHERE meal_type_id = ?').get(op.id) as { n: number };
					if (used.n > 0) {
						throw new PlanOpError(
							'mealTypeInUse',
							`${used.n === 1 ? 'One meal uses' : `${used.n} meals use`} this meal type. Move or remove ${used.n === 1 ? 'it' : 'them'} first.`,
							400,
							{ count: Number(used.n) }
						);
					}
					this.stmt('DELETE FROM meal_type WHERE id = ?').run(op.id);
					break;
				}
				case 'setMealTypeWindow': {
					// A default is never "away": the parser refuses it.
					const w = op.window?.kind === 'home' ? op.window : null;
					const r = this.stmt('UPDATE meal_type SET default_start = ?, default_end = ? WHERE id = ?')
						.run(w?.start ?? null, w?.end ?? null, op.id);
					if (Number(r.changes) === 0) throw new PlanOpError('mealTypeUnknown', 'Unknown meal type.', 404);
					break;
				}
				case 'setTakesLeftovers': {
					// Applies to leftovers placed from now on; planned ones stay.
					const r = this.stmt('UPDATE meal_type SET takes_leftovers = ? WHERE id = ?').run(op.takesLeftovers ? 1 : 0, op.id);
					if (Number(r.changes) === 0) throw new PlanOpError('mealTypeUnknown', 'Unknown meal type.', 404);
					break;
				}
			}
			if (listChanged) this.grocery.pruneChecks();
		});
		this.notifyChanged();
		if (listChanged) this.grocery.notifyChanged();
		return { skipped, entryId };
	}
}

/** Whole days from `a` to `b` (both YYYY-MM-DD, `b` not before `a`). */
function daysBetween(a: string, b: string): number {
	return Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
}

function toWindow(row: WindowRow): TimeWindow {
	return row.away === 1 || row.start_min === null || row.end_min === null
		? { kind: 'away' }
		: { kind: 'home', start: row.start_min, end: row.end_min };
}
