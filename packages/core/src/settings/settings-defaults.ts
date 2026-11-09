// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Default values for the parser settings. recipeLocale is left out on purpose
 * (CLAUDE.md trap "Silent English"): the plugin defaulted it to "en", so a
 * caller that forgot it parsed English with no type error. Spread these
 * defaults and add the locale: `{ ...DEFAULT_SETTINGS, recipeLocale: "pt-PT" }`.
 */
import type { RecipeBoxSettings } from "./settings-types";

export const DEFAULT_SETTINGS: Omit<RecipeBoxSettings, "recipeLocale"> = {
	ingredientsHeading: "Ingredients",
	instructionsHeading: "Instructions",
	notesHeading: "Notes",
	recipeType: "",
	recipeTypePropertyName: "type",
	useFirstBodyImageWhenFrontmatterEmpty: true,
	// The plugin pointed this at the upstream author's CDN. Dishdown ships no
	// default image, so the fallback is off until an operator sets one.
	defaultRecipeImage: "",
	lastMadeProperty: "lastMade",
	cookedCountProperty: "cookedCount",
	favoriteProperty: "favorite",
	allergensProperty: "allergens",
	dietProperty: "diet",
	servingsProperty: "servings",
	prepTimeProperty: "prepTime",
	cookTimeProperty: "cookTime",
	totalTimeProperty: "totalTime",
	imageProperty: "image",
	caloriesProperty: "calories",
	proteinProperty: "protein",
	fatProperty: "fat",
	carbsProperty: "carbs",
	nutritionSource: "per-serving",
	ingredientUnitSynonyms: "",
	ingredientFillerWord: "of",
	ingredientPreserveNameCase: false,
};
