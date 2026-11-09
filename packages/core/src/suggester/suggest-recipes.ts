// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Top-level entry point for the meal suggester: filters the recipe pool with
 * the mode's filters, scores each candidate with its weighted rules, and
 * returns the top N results in descending score order.
 *
 * Dishdown: works on plain candidates (the server's recipe index) instead of
 * the Obsidian vault, and takes the field types from discoverFieldTypes.
 */
import type { SuggesterMode } from "./strategy-types";
import type { FieldType } from "../discovery/filter-types";
import { matchesFilters } from "../discovery/filter-evaluate";
import { scoreCandidate, computePoolRanges, type CandidateMeta } from "./score-recipes";

export interface SuggestCandidate<T> {
	item: T;
	meta: CandidateMeta;
}

export interface SuggestionResult<T> {
	item: T;
	score: number;
}

export interface SuggestOptions {
	/** Tiebreaker source, [0, 1). Equal scores come out shuffled. */
	random?: () => number;
}

/** Runs the full filter-then-score pipeline for a mode. */
export function suggestRecipes<T>(
	candidates: Iterable<SuggestCandidate<T>>,
	mode: SuggesterMode,
	fieldTypes: Record<string, FieldType>,
	maxResults: number,
	options: SuggestOptions = {},
): SuggestionResult<T>[] {
	const random = options.random ?? Math.random;

	const pool: SuggestCandidate<T>[] = [];
	for (const c of candidates) {
		if (matchesFilters(c.meta.frontmatter, c.meta.tags, mode.filters)) pool.push(c);
	}

	// Compute pool-level field ranges for normalization.
	const poolRanges = computePoolRanges(pool.map((c) => c.meta), mode.rules, fieldTypes);

	// Score each candidate and add a random tiebreaker to shuffle equal scores.
	const scored = pool.map((c) => ({
		item: c.item,
		score: scoreCandidate(c.meta, mode.rules, fieldTypes, poolRanges),
		tiebreak: random(),
	}));

	// Sort descending; random tiebreaker resolves equal scores.
	scored.sort((a, b) => b.score - a.score || b.tiebreak - a.tiebreak);

	return scored.slice(0, Math.max(0, maxResults)).map((r) => ({ item: r.item, score: r.score }));
}

/**
 * Returns the active mode for the suggester: the marked default if one
 * exists, the last used if no default is set, or the first mode as fallback.
 */
export function resolveActiveMode(
	modes: readonly SuggesterMode[],
	lastUsedModeId: string | null = null,
): SuggesterMode | null {
	if (!modes.length) return null;

	const defaultMode = modes.find((s) => s.isDefault);
	if (defaultMode) return defaultMode;

	const lastUsed = lastUsedModeId ? modes.find((s) => s.id === lastUsedModeId) : undefined;
	return lastUsed ?? modes[0] ?? null;
}
