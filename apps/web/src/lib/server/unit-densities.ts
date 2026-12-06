/**
 * The densities a page needs to show amounts in the device's units (#130).
 * They are looked up per request, not stored in the cached `RecipeView`: the
 * household's gram weights (`nutrition/mapping.json`) can change at run time.
 */
import { densityOf, type Density, type DensityOverride } from '@dishdown/core';
import type { RecipeView } from '#lib/recipe-types.ts';

/** The density of each name that has one, keyed by the exact name string. */
export function densitiesFor(names: Iterable<string>, overrides: readonly DensityOverride[]): Record<string, Density> {
	const out: Record<string, Density> = {};
	for (const name of names) {
		if (name in out) continue;
		const density = densityOf(name, overrides);
		if (density) out[name] = density;
	}
	return out;
}

/** The densities of every ingredient name on a recipe page: its lines, and the lines "Add to list" stores. */
export function recipeDensities(recipe: RecipeView, overrides: readonly DensityOverride[]): Record<string, Density> {
	const names = new Set<string>();
	for (const group of recipe.ingredientGroups) for (const line of group.lines) if (line.parsed) names.add(line.parsed.name);
	for (const line of recipe.listLines) names.add(line.parsed.name);
	return densitiesFor(names, overrides);
}
