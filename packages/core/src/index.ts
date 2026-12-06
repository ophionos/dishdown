/**
 * @dishdown/core: the domain logic shared by every Dishdown app.
 *
 * The parser is ported from obsidian-recipebox. Every
 * ingredient parse entry point takes the locale as a required argument.
 */

/** Version of the core package. The web app reports it on GET /health. */
export const CORE_VERSION = '0.5.0';

/** Normalises line endings to LF. A pure placeholder function. */
export function toLf(text: string): string {
	return text.replace(/\r\n?/g, '\n');
}

// Shared types and the parser's settings subset.
export type * from './types.ts';
export type { RecipeBoxSettings } from './settings/settings-types.ts';
export { DEFAULT_SETTINGS } from './settings/settings-defaults.ts';
export { RECIPE_FRONTMATTER } from './settings/frontmatter-keys.ts';

// Frontmatter from note text (replaces Obsidian's metadata cache).
export * from './frontmatter.ts';

// Ingredient lines: quantities, units, vocabulary, cleaning, scaling.
export * from './parser/ingredient-parse.ts';
export * from './parser/quantity-parse.ts';
export * from './parser/quantity-format.ts';
export * from './parser/quantity-fractions.ts';
// Not getUnitLookup or compileUnitSynonyms: upstream leftovers with no caller,
// which match against the English table only and take no locale.
export { UNIT_SYNONYMS, type IngredientUnitOptions, type UnitLookup } from './parser/ingredient-units.ts';
export * from './parser/ingredient-amount.ts';
export * from './parser/ingredient-clean.ts';
export * from './parser/ingredient-qualifiers.ts';
export * from './parser/vocabulary.ts';
export * from './parser/phrase-normalise.ts';
export * from './parser/unit-aliases.ts';
export * from './parser/decimal-locale.ts';
export * from './parser/locales/index.ts';
export { inflect } from './parser/locales/inflect.ts';
export { pluralUnit, unitForAmount } from './parser/locales/unit-plurals.ts';
export type { ImportLabels } from './parser/locales/locale-types.ts';

// Recipe bodies: frontmatter strip, headings, RecipeMD, groups, cleanup.
export * from './parser/recipe-frontmatter-strip.ts';
export * from './parser/recipe-heading-search.ts';
export * from './parser/recipemd-sections.ts';
export * from './parser/code-fence.ts';
export * from './parser/recipe-ingredient-groups.ts';
export * from './parser/recipe-instruction-groups.ts';
export * from './parser/recipe-ingredients.ts';
export * from './parser/recipe-body-clean.ts';

// Recipe metadata from frontmatter.
export * from './parser/frontmatter-coerce.ts';
export * from './parser/duration-minutes.ts';
export * from './parser/frontmatter-lookup.ts';
export * from './parser/recipe-meta-aliases.ts';
export * from './parser/recipe-meta-read.ts';
export * from './parser/recipe-multiplier.ts';
export * from './parser/recipe-location.ts';
export * from './parser/resolve-hero-image.ts';

// Food-safety and diabetic-mode lookups.
export * from './parser/meat-temps.ts';
export * from './parser/meat-detect.ts';
export * from './parser/glycemic-dictionary.ts';
export * from './parser/glycemic-match.ts';

// Line rescaling (from the plugin's src/recipe-export).
export * from './recipe-export/rescale-ingredient-line.ts';
export * from './recipe-export/scale-name-amounts.ts';

// Ratings, the generic frontmatter filter engine and wikilink stripping.
export * from './parser/rating-read.ts';
export * from './discovery/filter-types.ts';
export * from './discovery/filter-evaluate.ts';
export * from './discovery/field-type-infer.ts';
export * from './discovery/field-discovery.ts';
export * from './utils/date-distance.ts';
export * from './utils/wikilink-strip.ts';

// Gallery sort and filter over plain GalleryItem values (server or browser).
export * from './gallery/gallery-types.ts';
export * from './gallery/gallery-item.ts';
export * from './gallery/gallery-sort.ts';
export * from './gallery/gallery-filters.ts';
export * from './gallery/gallery-search.ts';

// Timers: duration phrases in step text, timer input, display format.
export * from './timer/duration-detect.ts';
export * from './timer/parse-duration-input.ts';
export * from './timer/time-format.ts';

// Shopping list: categories per locale, consolidation from contribution rows, export.
export * from './grocery/category-match.ts';
export { CATEGORY_KEYWORDS, DEFAULT_CATEGORY_ORDER, OTHER_CATEGORY } from './grocery/category-dictionary.ts';
export * from './grocery/category-dictionary-pt.ts';
export { pickTagCategory } from './grocery/category-tags.ts';
export * from './grocery/grocery-list.ts';
export * from './grocery/staples.ts';
export * from './grocery/pantry.ts';
export * from './grocery/pantry-edit.ts';
export * from './grocery/pantry-use.ts';
export * from './grocery/aisles.ts';
export * from './grocery/recipe-refs.ts';
export * from './grocery/export-render.ts';

// Nutrition estimates (#44): normalised food tables, the converter's readers,
// gram weights, name candidates and the estimate.
export * from './nutrition/index.ts';
export * from './units/index.ts';

// Meal plan: calendar dates (UTC arithmetic), meal time windows, the Redom factor.
export * from './plan/plan-dates.ts';
export * from './plan/time-window.ts';

// Note writes: frontmatter keys in place, and the cook history.
export * from './note-write/frontmatter-write.ts';
export * from './note-write/title-heading.ts';
export * from './note-write/rename-links.ts';
export * from './cook-history/cook-history.ts';

// Meal suggester: named modes (filters and positional scoring rules).
export * from './suggester/strategy-types.ts';
export * from './suggester/built-in-strategies.ts';
export * from './suggester/score-recipes.ts';
export * from './suggester/suggest-recipes.ts';
export * from './suggester/result-info-line.ts';
export * from './suggester/pantry-coverage.ts';

// The note template and its inputs (from the plugin's src/importer; the "New
// recipe" form, and import).
export * from './importer/recipe-extract-types.ts';
export * from './importer/note-filename.ts';
export * from './importer/recipe-group-textarea.ts';
export * from './importer/note-template-tokens.ts';
export * from './importer/note-template-render.ts';
// Import: pasted text, social captions and schema.org Recipe data.
export * from './importer/import-labels.ts';
export * from './importer/text-recipe-parse.ts';
export * from './importer/social-meta-extract.ts';
export * from './importer/social-platform-detect.ts';
export * from './importer/schema-recipe.ts';
// US measures to metric, once at import (#37).
export * from './importer/us-units.ts';
// Per-site import rules (web server) read their numbers and times with these.
export * from './importer/nutrient-parse.ts';
export * from './importer/parse-import-duration.ts';
export * from './parser/nutrition-fields.ts';
// File import (schema.org JSON and Mealie exports; the browser reads the files).
export * from './importer/file-import/file-import-types.ts';
export * from './importer/file-import/file-import-detect.ts';
export * from './importer/file-import/file-import-units.ts';
export * from './importer/file-import/file-import-zip.ts';
export * from './importer/file-import/file-import-convert.ts';
export * from './importer/file-import/image-filename.ts';
export * from './importer/file-import/adapters/mealie-to-extracted.ts';
export * from './importer/file-import/adapters/schema-org-to-extracted.ts';

// The structured recipe editor.
export * from './recipe-edit/section-locate.ts';
export * from './recipe-edit/section-eligibility.ts';
export * from './recipe-edit/section-render.ts';
export * from './recipe-edit/load-recipe-for-edit.ts';
export * from './recipe-edit/apply-section-edits.ts';
export * from './recipe-edit/apply-frontmatter-edits.ts';
