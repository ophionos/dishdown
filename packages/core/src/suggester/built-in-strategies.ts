// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * The built-in suggester modes shipped with the plugin.
 * All are fully editable by the user but cannot be deleted (isBuiltin=true).
 * Field names reference the plugin defaults; if the user has renamed a property
 * in settings, they can edit the rule to match.
 */
import type { SuggesterMode } from "./strategy-types";
import { PANTRY_COVERAGE_FIELD } from "./pantry-coverage";

export const BUILTIN_MODE_IDS = {
	rediscover: "builtin-rediscover",
	goTo: "builtin-go-to",
	findNew: "builtin-find-new",
	/** Dishdown (#131). Hidden when the Pantry feature is off. */
	useWhatIHave: "builtin-use-what-i-have",
};

/** Built-in modes that need the Pantry feature (#131, #124). */
export const PANTRY_MODE_IDS: readonly string[] = [BUILTIN_MODE_IDS.useWhatIHave];

export const BUILTIN_MODES: SuggesterMode[] = [
	{
		id: BUILTIN_MODE_IDS.rediscover,
		name: "Rediscover favorite recipes",
		isBuiltin: true,
		isDefault: false,
		filters: [],
		rules: [
			// First (highest weight): long gap since last made — favor neglected recipes.
			{ field: "lastMade", direction: "favor-low" },
			// Second: favorites you've stopped making rise above plain neglected ones.
			{ field: "favorite", direction: "favor-high" },
			// Third (lowest weight): secondary boost for rarely-cooked recipes.
			{ field: "cookedCount", direction: "favor-low" },
		],
	},
	{
		id: BUILTIN_MODE_IDS.goTo,
		name: "My Go-to recipes",
		isBuiltin: true,
		isDefault: false,
		filters: [],
		rules: [
			// First (highest weight): favorites.
			{ field: "favorite", direction: "favor-high" },
			// Second: proven, often-made recipes.
			{ field: "cookedCount", direction: "favor-high" },
		],
	},
	{
		id: BUILTIN_MODE_IDS.findNew,
		name: "Find new recipes",
		isBuiltin: true,
		isDefault: true,
		filters: [],
		rules: [
			// First (highest weight): prefer recipes that have never been made at all.
			{ field: "lastMade", direction: "favor-none" },
			// Second: skip favorites, those belong in Go-to, not the discovery pile.
			{ field: "favorite", direction: "favor-low" },
			// Third: lowest cook count as a proxy for "recently added to the vault."
			{ field: "cookedCount", direction: "favor-none" },
		],
	},
	{
		// Dishdown (#131): cook from what the pantry has.
		id: BUILTIN_MODE_IDS.useWhatIHave,
		name: "Use what I have",
		isBuiltin: true,
		isDefault: false,
		filters: [],
		rules: [
			// First (highest weight): the share of the ingredients the pantry has.
			{ field: PANTRY_COVERAGE_FIELD, direction: "favor-high" },
			// Second: among equal coverage, the recipe not made for the longest time.
			{ field: "lastMade", direction: "favor-low" },
		],
	},
];
