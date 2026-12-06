/**
 * Pantry coverage (#131): how much of a recipe the household's pantry has.
 * Dishdown code, not from the plugin.
 *
 * Coverage is covered lines / counted lines. Staple lines (salt, pepper,
 * water, oil, "q.b.": `isStapleLine`) are not counted. Amounts are ignored: a
 * line is covered when pantry.md has a line with the same name part of the
 * grocery key, as `applyPantry` matches.
 *
 * In a scoring rule the pseudo-field `PANTRY_COVERAGE_FIELD` scores the
 * coverage as it is (0 to 1), not normalised over the pool, so "all of it" is
 * always the top.
 */
import type { ParsedIngredient } from "../types";
import type { PantryLine } from "../grocery/pantry";
import type { SuggesterMode } from "./strategy-types";
import { ingredientKey } from "../parser/ingredient-clean";
import { nameOfKey } from "../grocery/pantry";
import { isStapleLine } from "../grocery/staples";

/** The scoring-rule field of pantry coverage. Frontmatter keys never start with "@" in practice. */
export const PANTRY_COVERAGE_FIELD = "@pantry";

export interface PantryCoverage {
	/** Counted lines that the pantry has. */
	covered: number;
	/** Lines with a name that are not staples. */
	counted: number;
}

/** The name parts of the pantry's lines, for `pantryCoverage`. */
export function pantryNames(pantry: readonly PantryLine[]): Set<string> {
	const names = new Set<string>();
	for (const line of pantry) names.add(nameOfKey(ingredientKey(line.parsed.name, "")));
	return names;
}

/** The coverage of one recipe's parsed lines. An unknown locale throws (`isStapleLine`). */
export function pantryCoverage(
	lines: readonly (ParsedIngredient | null)[],
	names: ReadonlySet<string>,
	locale: string,
): PantryCoverage {
	let covered = 0;
	let counted = 0;
	for (const line of lines) {
		if (!line || !line.name) continue;
		if (isStapleLine(line, locale)) continue;
		counted++;
		if (names.has(nameOfKey(ingredientKey(line.name, "")))) covered++;
	}
	return { covered, counted };
}

/** The share covered, 0 to 1; null when no line is counted. */
export function coverageRatio(coverage: PantryCoverage | null | undefined): number | null {
	if (!coverage || coverage.counted === 0) return null;
	return coverage.covered / coverage.counted;
}

/** True when the mode scores by pantry coverage. */
export function usesPantry(mode: SuggesterMode): boolean {
	return mode.rules.some((r) => r.field === PANTRY_COVERAGE_FIELD);
}

/** The mode without its pantry rules, for when the Pantry feature is off. */
export function withoutPantryRules(mode: SuggesterMode): SuggesterMode {
	return usesPantry(mode) ? { ...mode, rules: mode.rules.filter((r) => r.field !== PANTRY_COVERAGE_FIELD) } : mode;
}
