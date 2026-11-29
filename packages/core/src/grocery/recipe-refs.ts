/**
 * Dishdown (#36): recipe references. An ingredient line `[[Molho holandês]]`
 * (one batch) or `*½* [[Molho holandês]]` stands for the linked recipe's own
 * ingredients. The parser marks those lines (`ParsedIngredient.recipeRef`);
 * this module replaces them with the linked lines, each with the factor its
 * amounts are multiplied by.
 *
 * Core cannot read notes, so the caller resolves a link target. A target that
 * does not resolve to one note, a cycle, or a chain deeper than MAX_REF_DEPTH
 * keeps the reference as a normal line.
 */
import type { ParsedIngredient } from "../types";

/** A recipe a reference resolved to. */
export interface RefRecipe {
	/** Unique per note (its path), for cycle detection. */
	id: string;
	title: string;
	lines: readonly (ParsedIngredient | null)[];
}

/** One line after expansion. */
export interface ExpandedIngredient {
	parsed: ParsedIngredient;
	/** Batches of the linked recipe; 1 for the recipe's own lines. */
	factor: number;
	/** Title of the top-level recipe the line came from; null for the recipe's own lines. */
	via: string | null;
}

/** References inside references are followed this many levels deep. */
export const MAX_REF_DEPTH = 4;

export function expandRecipeRefs(
	lines: readonly (ParsedIngredient | null)[],
	resolve: (target: string) => RefRecipe | null,
	options: { id: string },
): ExpandedIngredient[] {
	const out: ExpandedIngredient[] = [];
	// `path` holds the notes from the root to the current one, so a cycle stops
	// there, but two references to one note both expand.
	const walk = (current: readonly (ParsedIngredient | null)[], factor: number, via: string | null, path: readonly string[]) => {
		for (const p of current) {
			if (!p || !p.name) continue;
			const ref = p.recipeRef;
			const target = ref && path.length <= MAX_REF_DEPTH ? resolve(ref.target) : null;
			if (ref && target && !path.includes(target.id)) {
				walk(target.lines, factor * ref.batches, via ?? target.title, [...path, target.id]);
			} else {
				out.push({ parsed: p, factor, via });
			}
		}
	};
	walk(lines, 1, null, [options.id]);
	return out;
}
