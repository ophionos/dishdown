// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Builds the secondary info shown beneath each recipe title in the suggester
 * results list: active mode's scoring-field values (in rule order, capped at 3)
 * followed by prep/cook times when set. `buildInfoFacts` gives the facts as
 * data; `buildInfoTokens` phrases them in English.
 */
import type { RecipeBoxSettings } from "../settings/settings-types";
import type { SuggesterMode } from "./strategy-types";
import { RECIPE_FRONTMATTER } from "../settings/frontmatter-keys";
import { daysSince } from "../utils/date-distance";
import { formatMinutes } from "../parser/recipe-meta-read";
import { findValue } from "../parser/frontmatter-lookup";
import { getRecipeMetaAliases } from "../parser/recipe-meta-aliases";
import { PANTRY_COVERAGE_FIELD, type PantryCoverage } from "./pantry-coverage";

const MAX_RULE_TOKENS = 3;

/**
 * One piece of the info line as data, so a page can phrase it in its own
 * language (Dishdown: the server never translates). `buildInfoTokens` phrases
 * the same facts in English, as the plugin did.
 */
export type InfoFact =
	/** `days` is null when the recipe was never made (or the date does not read). */
	| { kind: "lastMade"; days: number | null }
	| { kind: "favorite" }
	/** 0 when the count is missing or zero ("never cooked"). */
	| { kind: "cookedCount"; count: number }
	| { kind: "field"; field: string; value: string }
	/** Dishdown (#131): pantry coverage, only when some line is counted. */
	| { kind: "pantry"; covered: number; counted: number }
	| { kind: "prepTime"; minutes: number }
	| { kind: "cookTime"; minutes: number };

/** The fact for one scoring-rule field, or null when there is nothing to show. */
function ruleFact(
	field: string,
	fm: Record<string, unknown>,
	settings: RecipeBoxSettings,
	now: Date,
	pantry: PantryCoverage | null,
): InfoFact | null {
	if (field === PANTRY_COVERAGE_FIELD) {
		return pantry && pantry.counted > 0 ? { kind: "pantry", covered: pantry.covered, counted: pantry.counted } : null;
	}

	const lastMadeKey = settings.lastMadeProperty;
	const aliases = getRecipeMetaAliases(settings);

	if (field === lastMadeKey || field === "lastMade") {
		const raw = fm[lastMadeKey] ?? fm["lastMade"];
		if (!raw || typeof raw !== "string") return { kind: "lastMade", days: null };
		return { kind: "lastMade", days: daysSince(raw, now) };
	}

	// favorite: only shown when true, to avoid clutter.
	if (field === settings.favoriteProperty || field === RECIPE_FRONTMATTER.favorite) {
		const val = findValue(fm, aliases.favorite);
		return val === true || val === "true" ? { kind: "favorite" } : null;
	}

	if (field === settings.cookedCountProperty || field === RECIPE_FRONTMATTER.cookedCount) {
		const raw = findValue(fm, aliases.cookedCount);
		return { kind: "cookedCount", count: typeof raw === "number" ? raw : 0 };
	}

	// Generic field: the raw value as a string, when it is a scalar.
	const val = fm[field];
	if (val === undefined || val === null || val === "") return null;
	if (typeof val !== "string" && typeof val !== "number" && typeof val !== "boolean") return null;
	return { kind: "field", field, value: String(val) };
}

/**
 * The facts for one recipe row: the active mode's scoring fields (in rule
 * order, at most 3), then the prep and cook times when set.
 */
export function buildInfoFacts(
	fm: Record<string, unknown>,
	mode: SuggesterMode,
	settings: RecipeBoxSettings,
	now: Date = new Date(),
	/** The recipe's pantry coverage (#131), for a rule on PANTRY_COVERAGE_FIELD. */
	pantry: PantryCoverage | null = null,
): InfoFact[] {
	const facts: InfoFact[] = [];
	for (const rule of mode.rules.slice(0, MAX_RULE_TOKENS)) {
		const f = ruleFact(rule.field, fm, settings, now, pantry);
		if (f !== null) facts.push(f);
	}
	const aliases = getRecipeMetaAliases(settings);
	const prep = findValue(fm, aliases.prepTime);
	if (typeof prep === "number" && prep > 0) facts.push({ kind: "prepTime", minutes: prep });
	const cook = findValue(fm, aliases.cookTime);
	if (typeof cook === "number" && cook > 0) facts.push({ kind: "cookTime", minutes: cook });
	return facts;
}

/** The plugin's English text for one fact. */
export function englishInfoToken(fact: InfoFact): string {
	switch (fact.kind) {
		case "lastMade":
			if (fact.days === null) return "Never made";
			if (fact.days === 0) return "Made today";
			if (fact.days === 1) return "Made yesterday";
			return `Last made ${fact.days}d ago`;
		case "favorite":
			return "Favorited";
		case "cookedCount":
			return fact.count === 0 ? "Never cooked" : `Made ${fact.count}x`;
		case "field":
			return `${fact.field}: ${fact.value}`;
		case "pantry":
			return `${fact.covered}/${fact.counted} in the pantry`;
		case "prepTime":
			return `Prep ${formatMinutes(fact.minutes)}`;
		case "cookTime":
			return `Cook ${formatMinutes(fact.minutes)}`;
	}
}

/**
 * Returns the list of info tokens for one recipe row, in English. Empty if
 * there is nothing meaningful to show. Caller joins with " · ".
 */
export function buildInfoTokens(
	fm: Record<string, unknown>,
	mode: SuggesterMode,
	settings: RecipeBoxSettings,
	now: Date = new Date(),
): string[] {
	return buildInfoFacts(fm, mode, settings, now).map((f) => englishInfoToken(f));
}
