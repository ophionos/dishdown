// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Reads and parses all ingredient lines from a recipe file, applying the
 * configured multiplier and filtering out lines tagged with #ignoreIngredient.
 */
import type { RecipeIngredient } from "../types";
import type { RecipeBoxSettings } from "../settings/settings-types";
import { parseFrontmatter, stripBom } from "../frontmatter";
import { ingredientParserOptions, parseIngredientLine } from "./ingredient-parse";
import { hasIgnoreTag } from "./ingredient-clean";
import { findHeadingIndex } from "./recipe-heading-search";
import { findRecipeMdIngredients } from "./recipemd-sections";
import { stripFrontmatter } from "./recipe-frontmatter-strip";
import { readRecipeMultiplier } from "./recipe-multiplier";

const LIST_ITEM_RE = /^[-*+]\s|^\d+\.\s/;

export function extractIngredientLines(body: string, headingName: string): string[] {
	const lines = body.split("\n");
	const { index, level } = findHeadingIndex(lines, headingName);

	if (index < 0) {
		// Without a heading, RecipeMD's ingredient block is the only reliable
		// boundary. The old catch-all below also matched numbered list items, so
		// instruction steps were returned as ingredients.
		const recipeMd = findRecipeMdIngredients(lines);
		if (recipeMd) {
			return lines.slice(recipeMd.start, recipeMd.end).filter(l => LIST_ITEM_RE.test(l));
		}
		return lines.filter(l => LIST_ITEM_RE.test(l));
	}

	const result: string[] = [];
	for (let i = index + 1; i < lines.length; i++) {
		const line = lines[i]!;
		const hMatch = line.match(/^(#{1,6})\s/);
		if (hMatch && hMatch[1]!.length <= level) break;
		if (LIST_ITEM_RE.test(line)) result.push(line);
	}
	return result;
}

/**
 * "Recipes/Bacalhau à Brás.md" -> "Bacalhau à Brás", like Obsidian's TFile.basename.
 * Obsidian paths always use "/"; node:path on Windows gives "\", so both separate.
 */
function basenameOf(path: string): string {
	const name = path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
	const dot = name.lastIndexOf(".");
	return dot > 0 ? name.slice(0, dot) : name;
}

/**
 * Dishdown: takes the note's path and text instead of Obsidian's App and
 * TFile, and reads the multiplier from the note's own frontmatter instead of
 * the metadata cache. Synchronous, because the caller already holds the text.
 */
export function parseRecipeFile(
	path: string,
	raw: string,
	settings: RecipeBoxSettings,
): RecipeIngredient[] {
	const text = stripBom(raw);
	const body = stripFrontmatter(text);
	const rawLines = extractIngredientLines(body, settings.ingredientsHeading);
	const multiplier = readRecipeMultiplier(parseFrontmatter(text).data);

	const results: RecipeIngredient[] = [];
	const parserOptions = ingredientParserOptions(settings);
	for (const line of rawLines) {
		const parsed = parseIngredientLine(line, parserOptions);
		if (!parsed || !parsed.name) continue;
		if (hasIgnoreTag(parsed.tags)) continue;
		results.push({
			...parsed,
			quantity: parsed.quantity !== null ? parsed.quantity * multiplier : null,
			sourcePath: path,
			sourceLabel: basenameOf(path),
		});
	}
	return results;
}
