/**
 * The meal suggester. The modes are in SQLite
 * (`suggester_mode`, migration 3), seeded with the plugin's built-in modes
 * (each mode once: a mode that ships later is added to an existing database).
 * A suggestion runs core's suggestRecipes over the in-memory index.
 *
 * Pantry coverage (#131) is scored only for a mode with the `@pantry` rule.
 * With the Pantry off (#124), the pantry modes are hidden and the rule is
 * not scored; a save from the editor keeps the stored rule.
 *
 * For a plan slot, recipes whose total time is longer than the slot's window
 * are left out, and an "away" slot gets no suggestions. A recipe without a
 * total time stays in: it is not known to be too long.
 */
import type { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import {
	BUILTIN_MODES,
	BUILTIN_MODE_IDS,
	buildInfoFacts,
	discoverFieldTypes,
	PANTRY_COVERAGE_FIELD,
	PANTRY_MODE_IDS,
	pantryCoverage,
	pantryNames,
	usesPantry,
	withoutPantryRules,
	inferFieldType,
	fitTimeWindow,
	resolveActiveMode,
	suggestRecipes,
	SCORING_DIRECTIONS,
	type FieldFilter,
	type FieldType,
	type PantryCoverage,
	type RecipeBoxSettings,
	type ScoringRule,
	type SuggesterMode
} from '@dishdown/core';
import type { ErrorCode, ErrorParams } from '#lib/error-codes.ts';
import type { ModeField, ModeOp, ModesData, SuggestData, SuggestQuery } from '#lib/suggest-types.ts';
import type { RecipeIndex } from './recipe-index.ts';
import type { PlanStore } from './plan-store.ts';
import type { PantryStore } from './pantry-store.ts';
import { StatementCache, transaction } from './db.ts';

/** The first seeding flag, which covered the three modes of the first version. Each mode now has its own flag. */
const SETTING_SEEDED_ALL = 'suggester.modesSeeded';
/** The modes that the all-modes flag covered. */
const LEGACY_SEEDED = [BUILTIN_MODE_IDS.rediscover, BUILTIN_MODE_IDS.goTo, BUILTIN_MODE_IDS.findNew];
const seededKey = (id: string) => `suggester.seeded.${id}`;

interface ModeRow {
	id: string;
	name: string;
	position: number;
	is_builtin: number;
	is_default: number;
	filters: string;
	rules: string;
}

/** A query the store refuses, with a message for the client. */
export class SuggestError extends Error {
	override name = 'SuggestError';
	constructor(
		readonly code: ErrorCode,
		message: string,
		readonly status: 400 | 404,
		readonly params?: ErrorParams
	) {
		super(message);
	}
}

export class SuggestStore {
	constructor(
		private readonly db: DatabaseSync,
		private readonly settings: RecipeBoxSettings,
		private readonly index: RecipeIndex,
		private readonly plan: PlanStore,
		private readonly pantry: PantryStore,
		private readonly locale: string,
		/** Pantry feature on (#124). Off hides the pantry modes and the pantry rule. */
		private readonly pantryOn: () => boolean
	) {
		this.statements = new StatementCache(db);
		this.seedModes();
	}

	private readonly statements: StatementCache;
	private derived?: {
		generation: number;
		pantryLines: readonly unknown[];
		coverage: Map<string, PantryCoverage>;
		fieldTypes: Record<string, FieldType> | null;
	};

	/** The modes in their order. */
	modes(): SuggesterMode[] {
		const rows = this.statements.prepare('SELECT * FROM suggester_mode ORDER BY position, id').all() as unknown as ModeRow[];
		return rows.map(toMode);
	}

	/** The modes the reader sees: without the pantry modes while the Pantry is off. Rules are untouched. */
	private visibleModes(): SuggesterMode[] {
		const modes = this.modes();
		return this.pantryOn() ? modes : modes.filter((m) => !PANTRY_MODE_IDS.includes(m.id));
	}

	/** The modes, and the fields and tags the editor offers (/settings). */
	modesData(): ModesData {
		const pantryOn = this.pantryOn();
		const recipes = this.index.all();
		const values = new Map<string, Set<unknown>>();
		const tags = new Set<string>();
		for (const r of recipes) {
			for (const t of r.tags) tags.add(t);
			for (const [key, value] of Object.entries(r.frontmatter)) {
				const items = Array.isArray(value) ? value : [value];
				// Objects (cookHistory entries) are not filterable.
				const scalars = items.filter((v) => v !== null && v !== undefined && typeof v !== 'object');
				if (scalars.length === 0) continue;
				const set = values.get(key) ?? new Set<unknown>();
				for (const v of scalars) set.add(v);
				values.set(key, set);
			}
		}
		// The plugin's picker always lists these three, even before any note has them.
		const builtins: [string, FieldType][] = [
			[this.settings.lastMadeProperty, 'date'],
			[this.settings.cookedCountProperty, 'number'],
			[this.settings.favoriteProperty, 'boolean']
		];
		const fields = new Map<string, ModeField>();
		for (const [key, type] of builtins) fields.set(key, { key, type, values: [] });
		if (pantryOn) fields.set(PANTRY_COVERAGE_FIELD, { key: PANTRY_COVERAGE_FIELD, type: 'number', values: [] });
		for (const [key, set] of values) {
			const sorted = [...set].map(String).sort(byName);
			fields.set(key, { key, type: fields.get(key)?.type ?? inferFieldType(set), values: sorted.slice(0, 100) });
		}
		return {
			modes: pantryOn ? this.modes() : this.visibleModes().map(withoutPantryRules),
			fields: [...fields.values()].sort((a, b) => byName(a.key, b.key)),
			tags: [...tags].sort(byName)
		};
	}

	/** Applies one editor operation in one transaction. */
	applyMode(op: ModeOp): void {
		transaction(this.db, () => {
			const now = new Date().toISOString();
			const pantryOn = this.pantryOn();
			const row = (id: string) => {
				const r = this.statements.prepare('SELECT * FROM suggester_mode WHERE id = ?').get(id) as ModeRow | undefined;
				if (!r || (!pantryOn && PANTRY_MODE_IDS.includes(id))) throw new SuggestError('modeUnknown', 'Unknown suggester mode.', 404);
				return r;
			};
			switch (op.op) {
				case 'createMode': {
					const id = `mode-${randomBytes(6).toString('hex')}`;
					const pos = (this.statements.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM suggester_mode').get() as { p: number }).p;
					this.statements
						.prepare("INSERT INTO suggester_mode (id, name, position, filters, rules, updated_at) VALUES (?, ?, ?, '[]', '[]', ?)")
						.run(id, op.name, pos, now);
					break;
				}
				case 'updateMode': {
					const stored = row(op.id);
					let rules = op.rules;
					if (!pantryOn) {
						// The editor never saw the pantry rules: keep them at their index (off never deletes data).
						rules = [...op.rules];
						toMode(stored).rules.forEach((rule, i) => {
							if (rule.field === PANTRY_COVERAGE_FIELD) rules.splice(Math.min(i, rules.length), 0, rule);
						});
					}
					if (op.isDefault) this.statements.prepare('UPDATE suggester_mode SET is_default = 0 WHERE id <> ?').run(op.id);
					this.statements
						.prepare('UPDATE suggester_mode SET name = ?, is_default = ?, filters = ?, rules = ?, updated_at = ? WHERE id = ?')
						.run(op.name, op.isDefault ? 1 : 0, JSON.stringify(op.filters), JSON.stringify(rules), now, op.id);
					break;
				}
				case 'moveMode': {
					row(op.id);
					// The swap is computed on the visible modes; a hidden mode keeps its place in the full order.
					const ids = this.modes().map((m) => m.id);
					const isHidden = (id: string) => !pantryOn && PANTRY_MODE_IDS.includes(id);
					const visible = ids.filter((id) => !isHidden(id));
					const from = visible.indexOf(op.id);
					const to = from + op.offset;
					if (to < 0 || to >= visible.length) break;
					[visible[from], visible[to]] = [visible[to]!, visible[from]!];
					let next = 0;
					ids.forEach((id, i) => {
						if (!isHidden(id)) ids[i] = visible[next++]!;
					});
					const set = this.statements.prepare('UPDATE suggester_mode SET position = ? WHERE id = ?');
					ids.forEach((id, i) => set.run(i, id));
					break;
				}
				case 'deleteMode':
					if (row(op.id).is_builtin === 1) throw new SuggestError('builtInModeDelete', 'A built-in mode cannot be deleted. Reset it instead.', 400);
					this.statements.prepare('DELETE FROM suggester_mode WHERE id = ?').run(op.id);
					break;
				case 'resetMode': {
					row(op.id);
					const shipped = BUILTIN_MODES.find((m) => m.id === op.id);
					if (!shipped) throw new SuggestError('notBuiltInMode', 'Only a built-in mode can be reset.', 400);
					// The default flag stays as the reader set it.
					this.statements
						.prepare('UPDATE suggester_mode SET name = ?, filters = ?, rules = ?, updated_at = ? WHERE id = ?')
						.run(shipped.name, JSON.stringify(shipped.filters), JSON.stringify(shipped.rules), now, op.id);
					break;
				}
			}
		});
	}

	/** Ranks the recipes with one mode, for a plan slot or for no slot. */
	suggest(query: SuggestQuery, random: () => number = Math.random): SuggestData {
		const pantryOn = this.pantryOn();
		const modes = this.visibleModes();
		const found =
			query.modeId === null ? resolveActiveMode(modes) : (modes.find((m) => m.id === query.modeId) ?? null);
		const mode = found !== null && !pantryOn ? withoutPantryRules(found) : found;
		if (query.modeId !== null && mode === null) throw new SuggestError('modeUnknown', 'Unknown suggester mode.', 404);

		let window = null;
		if (query.date !== null && query.mealTypeId !== null) {
			if (!this.plan.hasMealType(query.mealTypeId)) throw new SuggestError('mealTypeUnknown', 'Unknown meal type.', 404);
			window = this.plan.window(query.date, query.mealTypeId);
		}

		const data: SuggestData = {
			modes: modes.map((m) => ({ id: m.id, name: m.name, isDefault: m.isDefault })),
			modeId: mode?.id ?? null,
			window,
			hiddenByWindow: 0,
			results: []
		};
		if (mode === null || window?.kind === 'away') return data;

		const recipes = this.index.all();
		// Coverage is computed only for a mode that scores by it (#131).
		const pantryLines = this.pantry.lines();
		const names = pantryOn && usesPantry(mode) ? pantryNames(pantryLines) : null;
		// Coverage and field types depend only on the recipes and the pantry: keep them
		// until the index generation or the pantry lines (a new array on each reload) change.
		const generation = this.index.generation;
		if (this.derived?.generation !== generation || this.derived.pantryLines !== pantryLines) {
			this.derived = { generation, pantryLines, coverage: new Map(), fieldTypes: null };
		}
		const coverageCache = this.derived.coverage;
		const pantryOf = new Map<string, PantryCoverage>();
		const candidates = [];
		for (const r of recipes) {
			if (fitTimeWindow(r.meta.times.total ?? null, window) === 'too-long') {
				data.hiddenByWindow++;
				continue;
			}
			const meta: { frontmatter: Record<string, unknown>; tags: string[]; pantry?: PantryCoverage } = {
				frontmatter: r.frontmatter,
				tags: r.tags
			};
			if (names !== null) {
				let coverage = coverageCache.get(r.slug);
				if (!coverage) {
					const parsed = r.ingredientGroups.flatMap((group) => group.lines.map((line) => line.parsed));
					coverage = pantryCoverage(parsed, names, this.locale);
					coverageCache.set(r.slug, coverage);
				}
				meta.pantry = coverage;
				pantryOf.set(r.slug, coverage);
			}
			candidates.push({ item: r, meta });
		}
		const fieldTypes = (this.derived.fieldTypes ??= discoverFieldTypes(recipes.map((r) => r.frontmatter)));
		const now = new Date();
		data.results = suggestRecipes(candidates, mode, fieldTypes, query.limit, { random }).map(({ item: r }) => ({
			slug: r.slug,
			title: r.title,
			totalTime: r.meta.times.total ?? null,
			facts: buildInfoFacts(r.frontmatter, mode, this.settings, now, pantryOf.get(r.slug) ?? null)
		}));
		return data;
	}

	/**
	 * Creates each built-in mode once, behind its own flag. A mode that ships in
	 * a later version is added at the end; a deleted or changed mode is not
	 * brought back. The old all-modes flag stays in the database, unread.
	 */
	private seedModes(): void {
		const seeded = this.statements.prepare('SELECT 1 FROM app_setting WHERE key = ?');
		if (BUILTIN_MODES.every((m) => seeded.get(seededKey(m.id)))) return;
		transaction(this.db, () => {
			const insert = this.statements.prepare(
				'INSERT OR IGNORE INTO suggester_mode (id, name, position, is_builtin, is_default, filters, rules, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
			);
			const flag = this.statements.prepare('INSERT OR IGNORE INTO app_setting (key, value) VALUES (?, ?)');
			const now = new Date().toISOString();
			const legacy = this.statements.prepare('SELECT 1 FROM app_setting WHERE key = ?').get(SETTING_SEEDED_ALL) !== undefined;
			for (const m of BUILTIN_MODES) {
				if (seeded.get(seededKey(m.id))) continue;
				if (legacy && LEGACY_SEEDED.includes(m.id)) {
					// Seeded by the first version: a deleted mode stays deleted.
					flag.run(seededKey(m.id), '1');
					continue;
				}
				const pos = (this.statements.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM suggester_mode').get() as { p: number }).p;
				const hasDefault = this.statements.prepare('SELECT 1 FROM suggester_mode WHERE is_default = 1').get() !== undefined;
				// A fresh database gets the shipped order and default; a mode added later never takes the default.
				insert.run(m.id, m.name, pos, m.isBuiltin ? 1 : 0, m.isDefault && !hasDefault ? 1 : 0, JSON.stringify(m.filters), JSON.stringify(m.rules), now);
				flag.run(seededKey(m.id), '1');
			}
		});
	}
}

function byName(a: string, b: string): number {
	return a.localeCompare(b, undefined, { sensitivity: 'base' });
}

function parseJsonArray(text: string): unknown[] {
	try {
		const v: unknown = JSON.parse(text);
		return Array.isArray(v) ? v : [];
	} catch {
		return [];
	}
}

function isRule(v: unknown): v is ScoringRule {
	if (typeof v !== 'object' || v === null) return false;
	const r = v as Record<string, unknown>;
	return typeof r.field === 'string' && SCORING_DIRECTIONS.includes(r.direction as ScoringRule['direction']);
}

function isFilter(v: unknown): v is FieldFilter {
	if (typeof v !== 'object' || v === null) return false;
	const f = v as Record<string, unknown>;
	return typeof f.field === 'string' && typeof f.operator === 'string';
}

/** A row as a mode. A broken filter or rule is dropped, not fatal. */
function toMode(row: ModeRow): SuggesterMode {
	return {
		id: row.id,
		name: row.name,
		isBuiltin: row.is_builtin === 1,
		isDefault: row.is_default === 1,
		filters: parseJsonArray(row.filters).filter(isFilter),
		rules: parseJsonArray(row.rules).filter(isRule)
	};
}
