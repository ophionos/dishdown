/**
 * The data the server routes hand to the pages. Types only, safe to import from
 * client code: `import type { RecipeView } from '#lib/recipe-types.ts'`.
 *
 * Every string field is LF-only. Every `...Html` field is already-sanitised
 * HTML rendered on the server (markdown-it with `html: false`): render it with
 * `{@html}`. Every image URL is either `/images/...` (served by this app) or an
 * external `http(s)://` URL from the note.
 */
import type { Density, ExpandedIngredient, GalleryItem, InstructionGroup, ParsedIngredient, RecipeMeta } from '@dishdown/core';
import type { CodedMessage } from './error-codes.ts';
import type { ListRecipe } from './grocery-types.ts';
import type { CookHistoryView } from './history-types.ts';
import type { ShareLinkView } from './share-types.ts';

export type { GalleryItem, InstructionGroup, ParsedIngredient, RecipeMeta };

/** One card in the gallery. A GalleryItem, so core's sortGalleryItems / filterGalleryItems take it directly. */
export interface GalleryCard extends GalleryItem {
	slug: string;
	/** `/recipes/<slug>`. */
	href: string;
	/** Hero image URL, or null when the note has none or it does not resolve. */
	image: string | null;
	/** Minutes: frontmatter total time, else prep + cook. Same as meta.times.total. */
	totalTime: number | null;
	/** Base servings from frontmatter, or null. */
	servings: number | null;
}

/** Data of `/` (src/routes/+page.server.ts). */
export interface GalleryPageData {
	/** Sorted by title. */
	recipes: GalleryCard[];
	/** Distinct tags over all recipes, sorted. */
	tags: string[];
	/** Distinct folders over all recipes, sorted. */
	folders: string[];
	/** The configured recipe locale, for example "pt-PT". */
	locale: string;
}

export interface IngredientLineView {
	/** The source line with its list marker. */
	raw: string;
	/** The line without its list marker, rendered as inline HTML (keeps the author's `*200 g*` emphasis). */
	html: string;
	/**
	 * The parsed line, with BASE amounts (the frontmatter multiplier is not
	 * applied). Null when the line does not parse to an ingredient name.
	 */
	parsed: ParsedIngredient | null;
	/** Pass to core's formatScaledIngredient as `joiner` (pt-PT "de"). */
	joiner: string;
}

export interface IngredientGroupView {
	/** A sub-group heading ("Para o molho"), or null for the first, unnamed group. */
	heading: string | null;
	lines: IngredientLineView[];
}

export interface InstructionStepView {
	/**
	 * The step as block HTML. Duration phrases are wrapped as
	 * `<span class="dd-duration" data-min-seconds="900" data-max-seconds="1200">15 a 20 minutos</span>`.
	 */
	html: string;
}

export interface InstructionGroupView {
	heading: string | null;
	/** Markdown heading level of the sub-group heading (3 for "###"), 0 when heading is null. */
	headingLevel: number;
	steps: InstructionStepView[];
}

/** A trailing section after the method, such as "## Notas". */
export interface RecipeSectionView {
	/** Heading text, or null for text after the method that has no heading. */
	heading: string | null;
	/** Heading level (2 for "##"), 0 when heading is null. */
	level: number;
	/** The section body (without its heading) as block HTML, durations marked. */
	html: string;
}

export interface RecipeView {
	slug: string;
	/** Path relative to the recipes folder. */
	path: string;
	/** The file name without ".md" (Obsidian convention). */
	title: string;
	tags: string[];
	frontmatter: Record<string, unknown>;
	image: string | null;
	/** Base servings from frontmatter, or null. */
	servings: number | null;
	/** The note's `multiplier` frontmatter (default 1). Not applied to `parsed` amounts. */
	multiplier: number;
	meta: RecipeMeta;
	/** "recipemd": `---` dividers; "heading": an ingredients heading; "none": no ingredients found. */
	format: 'recipemd' | 'heading' | 'none';
	/** The configured recipe locale. */
	locale: string;
	/** Description between the title and the ingredients. "" when there is none. */
	introHtml: string;
	ingredientGroups: IngredientGroupView[];
	/**
	 * The lines "Add to list" stores (#36): a recipe reference expanded into the
	 * linked recipe's lines. On a share, the recipe's own lines only.
	 */
	listLines: ExpandedIngredient[];
	/** Prose between ingredients and steps, or a method written without list markers. Durations marked. */
	methodHtml: string;
	instructionGroups: InstructionGroupView[];
	sections: RecipeSectionView[];
	/** Problems found while parsing, for example invalid frontmatter YAML. */
	warnings: CodedMessage[];
	/** Cook history from the frontmatter, newest first. */
	history: CookHistoryView[];
	/** Recipes that use this one as an ingredient (#128), by title. Empty on a share. */
	usedIn: { slug: string; title: string }[];
	/** File modification time, epoch ms. */
	modified: number;
}

/** Data of `/recipes/[slug]` (src/routes/recipes/[slug]/+page.server.ts). */
export interface RecipePageData {
	recipe: RecipeView;
	/** This recipe's entry on the shopping list, or null when it has no rows there. */
	onList: ListRecipe | null;
	/** The active share links of this recipe, newest first. */
	shares: ShareLinkView[];
	/**
	 * The density of each ingredient name on the page that has one (#130), by
	 * `parsed.name`, for the amounts in the device's units. Not part of the
	 * cached `RecipeView`: the household's gram weights change at run time.
	 */
	densities: Record<string, Density>;
}
