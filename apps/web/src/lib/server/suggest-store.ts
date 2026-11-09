/**
 * The meal suggester (DESIGN.md §11 step 6b). The modes are in SQLite
 * (`suggester_mode`, migration 3), seeded once with the plugin's built-in
 * modes. A suggestion runs core's suggestRecipes over the in-memory index.
 *
 * For a plan slot, recipes whose total time is longer than the slot's window
 * are left out, and an "away" slot gets no suggestions. A recipe without a
 * total time stays in: it is not known to be too long.
 */
import type { DatabaseSync } from 'node:sqlite';
import {
	BUILTIN_MODES,
	buildInfoTokens,
	discoverFieldTypes,
	fitTimeWindow,
	resolveActiveMode,
	suggestRecipes,
	SCORING_DIRECTIONS,
	type FieldFilter,
	type RecipeBoxSettings,
	type ScoringRule,
	type SuggesterMode
} from '@dishdown/core';
import type { SuggestData, SuggestQuery } from '#lib/suggest-types.ts';
import type { RecipeIndex } from './recipe-index.ts';
import type { PlanStore } from './plan-store.ts';
import { transaction } from './db.ts';

const SETTING_SEEDED = 'suggester.modesSeeded';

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
		message: string,
		readonly status: 400 | 404
	) {
		super(message);
	}
}

export class SuggestStore {
	constructor(
		private readonly db: DatabaseSync,
		private readonly settings: RecipeBoxSettings,
		private readonly index: RecipeIndex,
		private readonly plan: PlanStore
	) {
		this.seedModes();
	}

	/** The modes in their order. */
	modes(): SuggesterMode[] {
		const rows = this.db.prepare('SELECT * FROM suggester_mode ORDER BY position, id').all() as unknown as ModeRow[];
		return rows.map(toMode);
	}

	/** Ranks the recipes with one mode, for a plan slot or for no slot. */
	suggest(query: SuggestQuery, random: () => number = Math.random): SuggestData {
		const modes = this.modes();
		const mode =
			query.modeId === null ? resolveActiveMode(modes) : (modes.find((m) => m.id === query.modeId) ?? null);
		if (query.modeId !== null && mode === null) throw new SuggestError('Unknown suggester mode.', 404);

		let window = null;
		if (query.date !== null && query.mealTypeId !== null) {
			if (!this.plan.hasMealType(query.mealTypeId)) throw new SuggestError('Unknown meal type.', 404);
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
		const candidates = [];
		for (const r of recipes) {
			if (fitTimeWindow(r.meta.times.total ?? null, window) === 'too-long') {
				data.hiddenByWindow++;
				continue;
			}
			candidates.push({ item: r, meta: { frontmatter: r.frontmatter, tags: r.tags } });
		}
		const fieldTypes = discoverFieldTypes(recipes.map((r) => r.frontmatter));
		const now = new Date();
		data.results = suggestRecipes(candidates, mode, fieldTypes, query.limit, { random }).map(({ item: r }) => ({
			slug: r.slug,
			title: r.title,
			totalTime: r.meta.times.total ?? null,
			tokens: buildInfoTokens(r.frontmatter, mode, this.settings, now)
		}));
		return data;
	}

	/** Creates the built-in modes once. A deleted or changed mode is not brought back. */
	private seedModes(): void {
		if (this.db.prepare('SELECT 1 FROM app_setting WHERE key = ?').get(SETTING_SEEDED)) return;
		transaction(this.db, () => {
			const insert = this.db.prepare(
				'INSERT OR IGNORE INTO suggester_mode (id, name, position, is_builtin, is_default, filters, rules, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
			);
			const now = new Date().toISOString();
			BUILTIN_MODES.forEach((m, i) =>
				insert.run(m.id, m.name, i, m.isBuiltin ? 1 : 0, m.isDefault ? 1 : 0, JSON.stringify(m.filters), JSON.stringify(m.rules), now)
			);
			this.db.prepare('INSERT INTO app_setting (key, value) VALUES (?, ?)').run(SETTING_SEEDED, '1');
		});
	}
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
