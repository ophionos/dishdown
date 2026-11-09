// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Reads the recipe scaling multiplier from the "multiplier" frontmatter field,
 * defaulting to 1 when absent or invalid.
 */
import { RECIPE_FRONTMATTER } from "../settings/frontmatter-keys";

// Dishdown: takes the parsed frontmatter object (see src/frontmatter.ts)
// instead of Obsidian's CachedMetadata.
export function readRecipeMultiplier(frontmatter: Record<string, unknown> | null): number {
	const fm = frontmatter ?? {};
	const raw = fm[RECIPE_FRONTMATTER.multiplier];
	const value = typeof raw === "string" ? Number(raw) : raw;
	if (typeof value !== "number" || !isFinite(value) || value <= 0) return 1;
	return value;
}
