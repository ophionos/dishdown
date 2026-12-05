/**
 * The ingredient lines of a recipe as the shopping list sees them (#36): a
 * reference line (`- *½* [[Molho holandês]]`) is replaced by the linked
 * recipe's own lines. The store and the recipe view both call this, so the
 * dialog shows exactly what the server stores. A linked recipe counts as one
 * batch as written: its `multiplier` is not applied.
 */
import { expandRecipeRefs, type ExpandedIngredient, type ParsedIngredient } from '@dishdown/core';
import type { IndexedRecipe, RecipeIndex } from './recipe-index.ts';

export function flatParsed(recipe: IndexedRecipe): (ParsedIngredient | null)[] {
	return recipe.ingredientGroups.flatMap((g) => g.lines.map((l) => l.parsed));
}

export function expandedLinesOf(index: RecipeIndex, recipe: IndexedRecipe): ExpandedIngredient[] {
	return expandRecipeRefs(
		flatParsed(recipe),
		(target) => {
			const found = index.resolveRecipeRef(target);
			return found ? { id: found.path, title: found.title, lines: flatParsed(found) } : null;
		},
		{ id: recipe.path }
	);
}

/** The recipe's own lines, with no expansion: for a share, which must not leak other notes. */
export function ownLinesOf(recipe: IndexedRecipe): ExpandedIngredient[] {
	return flatParsed(recipe).flatMap((parsed) => (parsed ? [{ parsed, factor: 1, via: null }] : []));
}
