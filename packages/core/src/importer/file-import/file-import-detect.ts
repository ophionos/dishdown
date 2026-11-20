// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Classifies a parsed JSON object as a Mealie export, a schema.org Recipe, or
 * unsupported. Mealie is checked first: its JSON borrows schema.org field
 * names (recipeIngredient, recipeYield) without being schema.org, so testing
 * schema.org first would misroute it and lose ingredient sections.
 */
import { findSchemaRecipe, isJsonObject, type JsonObject } from "../schema-recipe";
import type { ImportFormat } from "./file-import-types";

// Mealie's export uses snake_case (org_url, recipe_ingredient) in current
// versions; the camelCase spellings are its older API shape, kept as a fallback.
function isMealie(data: JsonObject): boolean {
	if (typeof data["slug"] !== "string") return false;
	if ("org_url" in data || "orgURL" in data) return true;
	const ingredients = data["recipe_ingredient"] ?? data["recipeIngredient"];
	return Array.isArray(ingredients) && ingredients.some((i) => isJsonObject(i));
}

export function detectFormat(data: unknown): ImportFormat | null {
	if (!isJsonObject(data)) return null;
	if (isMealie(data)) return "mealie";
	if (findSchemaRecipe(data)) return "schema-org";
	return null;
}
