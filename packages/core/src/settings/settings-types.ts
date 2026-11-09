// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * The subset of the plugin's RecipeBoxSettings that src/parser reads. The
 * plugin's interface also carries UI, grocery, meal-plan and persisted-state
 * fields; those come over with the modules that use them, never before.
 */
export interface RecipeBoxSettings {
	// Recipe location & structure
	ingredientsHeading: string;

	// Recipe view behavior
	useFirstBodyImageWhenFrontmatterEmpty: boolean;
	// Path, wikilink, or URL -- same value format as a frontmatter image
	// property. Used when no real image is found. Empty string disables the
	// fallback. Never applied to public shares.
	defaultRecipeImage: string;

	// Cook history tracking
	lastMadeProperty: string;
	cookedCountProperty: string;
	favoriteProperty: string;

	// Allergens
	allergensProperty: string;
	dietProperty: string;
	servingsProperty: string;
	prepTimeProperty: string;
	cookTimeProperty: string;
	totalTimeProperty: string;

	// Nutrition property names
	imageProperty: string;

	// Ingredient parsing
	/**
	 * Built-in vocabulary layer (units, qualifiers, numerals, prepositions and
	 * import words) under ingredientUnitSynonyms and ingredientFillerWord. The
	 * user fields always win over it.
	 *
	 * Dishdown: required, and deliberately absent from DEFAULT_SETTINGS, so a
	 * caller must choose a locale instead of silently parsing English.
	 */
	recipeLocale: string;
	// Ingredient parsing aliases use one mapping per line: alias, alias -> unit.
	ingredientUnitSynonyms: string;
	ingredientFillerWord: string;
	ingredientPreserveNameCase: boolean;
}
