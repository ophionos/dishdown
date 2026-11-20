/**
 * Converts a schema.org Recipe (a JSON file's contents) to ExtractedRecipe with
 * Dishdown's own schema reader (DESIGN.md §11 step 6d). No synthetic HTML page.
 */
import type { ExtractedRecipe } from "../../recipe-extract-types";
import { findSchemaRecipe, schemaRecipeToExtracted } from "../../schema-recipe";

export function schemaOrgToExtracted(data: unknown): ExtractedRecipe | null {
	const node = findSchemaRecipe(data);
	if (!node) return null;
	const url = typeof node["url"] === "string" ? node["url"].trim() : "";
	const recipe = schemaRecipeToExtracted(node, /^https?:\/\//i.test(url) ? url : "");
	if (!recipe) return null;
	// A schema.org image can be a relative path (Nextcloud) that points at
	// nothing once the file leaves its app; only keep URLs we can fetch.
	const hero = recipe.heroImage && /^https?:\/\//i.test(recipe.heroImage) ? recipe.heroImage : null;
	// "notes" is not a schema.org Recipe property, but Mealie writes one (an
	// array of strings); keep it when nothing else supplied notes.
	const rawNotes = node["notes"];
	const extraNotes = Array.isArray(rawNotes)
		? rawNotes.filter((n): n is string => typeof n === "string" && n.trim() !== "").map((n) => n.trim())
		: [];
	const notesGroups = recipe.notesGroups.length === 0 && extraNotes.length > 0 ? [{ name: null, items: extraNotes }] : recipe.notesGroups;
	return { ...recipe, notesGroups, heroImage: hero };
}
