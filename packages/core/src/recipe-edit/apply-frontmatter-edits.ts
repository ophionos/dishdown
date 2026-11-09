// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Applies edited frontmatter values to a plain object (the callback argument
 * of processFrontMatter), touching only keys the user changed. Always writes
 * the configured property name and deletes any alias key the value used to
 * live under, so `prep: 15` and `prepTime: 20` never coexist.
 */
import type { RecipeBoxSettings } from "../settings/settings-types";
import { getRecipeMetaAliases, type RecipeMetaAliases } from "../parser/recipe-meta-aliases";
import { NUTRITION_FIELDS } from "../parser/nutrition-fields";

/** Keyed by settingsKey (e.g. "caloriesProperty"), same key the form uses for its draft. */
export type NutritionEditValues = Partial<Record<string, string>>;

/**
 * Writes edited nutrition values. From the plugin's nutrition-write.ts: always
 * targets the configured property name (never an alias), always flattens the
 * legacy nested `nutrition: {}` block, and deletes the alias/nested keys a
 * value used to live under.
 */
export function applyNutritionEdits(fm: Record<string, unknown>, settings: RecipeBoxSettings, values: NutritionEditValues): void {
	const nested = fm["nutrition"];
	const nestedObj = nested && typeof nested === "object" && !Array.isArray(nested) ? (nested as Record<string, unknown>) : null;

	for (const field of NUTRITION_FIELDS) {
		const configuredKey = settings[field.settingsKey];
		const staleKeys = [configuredKey, ...field.aliases].filter((k) => k !== configuredKey);

		for (const alias of staleKeys) {
			delete fm[alias];
			if (nestedObj) delete nestedObj[alias];
		}
		if (nestedObj) delete nestedObj[configuredKey];

		const raw = values[field.settingsKey] ?? "";
		const trimmed = raw.trim();
		if (trimmed === "") {
			delete fm[configuredKey];
			continue;
		}
		const num = parseFloat(trimmed);
		if (isFinite(num)) fm[configuredKey] = num;
	}

	if (nestedObj && Object.keys(nestedObj).length === 0) {
		delete fm["nutrition"];
	}
}

/** Dishdown: named FieldEdits (core's note writer already exports a FrontmatterEdits). */
export interface FieldEdits {
	image?: string;
	prepTime?: string;
	cookTime?: string;
	totalTime?: string;
	servings?: string;
	nutrition?: NutritionEditValues;
}

const PLAIN_NUMBER_RE = /^\d+(?:\.\d+)?$/;

// Plain numbers are stored as YAML numbers (what the template and the
// nutrition editor write); anything else ("4-6", "1h 30m") stays a string.
function coerce(value: string): string | number {
	return PLAIN_NUMBER_RE.test(value) ? Number(value) : value;
}

function writeKey(fm: Record<string, unknown>, configuredKey: string, aliasKeys: string[], value: string): void {
	// Case-insensitive, matching findValue, so a `Prep:` key is cleaned up too.
	const known = new Set([configuredKey, ...aliasKeys].map((k) => k.toLowerCase()));
	for (const key of Object.keys(fm)) {
		if (known.has(key.toLowerCase())) delete fm[key];
	}
	const trimmed = value.trim();
	if (trimmed !== "") fm[configuredKey] = coerce(trimmed);
}

export function applyFrontmatterEdits(
	fm: Record<string, unknown>,
	settings: RecipeBoxSettings,
	edits: FieldEdits,
): void {
	const aliases: RecipeMetaAliases = getRecipeMetaAliases(settings);
	if (edits.image !== undefined) {
		// Images are paths/URLs, never numbers: skip coerce by writing directly.
		const known = new Set(aliases.image.map((k) => k.toLowerCase()));
		for (const key of Object.keys(fm)) if (known.has(key.toLowerCase())) delete fm[key];
		if (edits.image.trim() !== "") fm[settings.imageProperty] = edits.image.trim();
	}
	if (edits.prepTime !== undefined) writeKey(fm, settings.prepTimeProperty, aliases.prepTime, edits.prepTime);
	if (edits.cookTime !== undefined) writeKey(fm, settings.cookTimeProperty, aliases.cookTime, edits.cookTime);
	if (edits.totalTime !== undefined) writeKey(fm, settings.totalTimeProperty, aliases.totalTime, edits.totalTime);
	if (edits.servings !== undefined) writeKey(fm, settings.servingsProperty, aliases.servings, edits.servings);
	if (edits.nutrition) applyNutritionEdits(fm, settings, edits.nutrition);
}

export function hasFieldEdits(edits: FieldEdits): boolean {
	return Object.values(edits).some((v) => v !== undefined);
}

/**
 * Dishdown: the edits as key changes for setFrontmatterKeys, which rewrites
 * only the lines of changed keys (the plugin's processFrontMatter re-serialised
 * the whole block). A removed key maps to `undefined`.
 */
export function fieldEditKeyChanges(
	fm: Readonly<Record<string, unknown>>,
	settings: RecipeBoxSettings,
	edits: FieldEdits,
): Record<string, unknown> {
	// Frontmatter is plain YAML data (no dates: the core schema), so JSON copies it.
	const after = JSON.parse(JSON.stringify(fm)) as Record<string, unknown>;
	applyFrontmatterEdits(after, settings, edits);
	const changes: Record<string, unknown> = {};
	for (const key of Object.keys(fm)) {
		if (!Object.hasOwn(after, key)) changes[key] = undefined;
	}
	for (const [key, value] of Object.entries(after)) {
		if (!Object.hasOwn(fm, key) || JSON.stringify(fm[key]) !== JSON.stringify(value)) changes[key] = value;
	}
	return changes;
}
