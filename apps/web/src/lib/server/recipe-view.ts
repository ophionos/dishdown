/**
 * Turns index entries into the page data in #lib/recipe-types.ts. Rendering
 * happens here, not at parse time, because wikilinks and image URLs depend on
 * other files: a link to a recipe added later must work without reparsing the
 * note that links to it. Results are cached per index generation.
 */
import { distinctFolders, distinctTags } from '@dishdown/core';
import { cookHistoryView } from './cook-history-store.ts';
import type {
	GalleryCard,
	GalleryPageData,
	InstructionGroupView,
	RecipeSectionView,
	RecipeView
} from '#lib/recipe-types.ts';
import type { IndexedRecipe, RecipeIndex } from './recipe-index.ts';
import { expandedLinesOf, ownLinesOf } from './recipe-refs.ts';
import { renderInline, renderMarkdown, type RenderEnv } from './markdown.ts';

export function recipeHref(slug: string): string {
	return `/recipes/${encodeURIComponent(slug)}`;
}

/**
 * Builds the view for a share link: no links to other
 * recipes, no cook history, and every image URL goes through `mapImage`, which
 * also tells the ShareStore which images the page refers to.
 */
export interface ShareViewOptions {
	mapImage(url: string): string;
}

function heroUrl(index: RecipeIndex, recipe: IndexedRecipe, share?: ShareViewOptions): string | null {
	if (!recipe.heroValue) return null;
	const url = index.attachments?.resolveUrl(recipe.heroValue, recipe.path) ?? null;
	return url && share ? share.mapImage(url) : url;
}

function renderEnv(index: RecipeIndex, recipe: IndexedRecipe, durations: boolean, share?: ShareViewOptions): RenderEnv {
	return {
		durations,
		resolveRecipe: (target) => {
			// A shared page shows a wikilink as plain text.
			if (share) return null;
			const found = index.resolveWikilink(target);
			return found ? recipeHref(found.slug) : null;
		},
		resolveImage: (target) => {
			const url = index.attachments?.resolveUrl(target, recipe.path) ?? null;
			return url && share ? share.mapImage(url) : url;
		}
	};
}

const HEADING_RE = /^(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/;
const FENCE_RE = /^\s{0,3}(`{3,}|~{3,})/;

/**
 * Splits the text after the method into sections at each heading of the
 * level of the first heading or higher (outside fenced code).
 */
export function splitSections(markdown: string): { heading: string | null; level: number; body: string }[] {
	if (!markdown.trim()) return [];
	const lines = markdown.split('\n');
	let splitLevel = 0;
	let fence: string | null = null;
	const sections: { heading: string | null; level: number; lines: string[] }[] = [];
	let current: { heading: string | null; level: number; lines: string[] } = { heading: null, level: 0, lines: [] };

	for (const line of lines) {
		const fenceMatch = line.match(FENCE_RE);
		if (fenceMatch) {
			const marker = fenceMatch[1]!;
			if (fence === null) fence = marker[0]!;
			else if (marker[0] === fence) fence = null;
		}
		const heading = fence === null && !fenceMatch ? line.match(HEADING_RE) : null;
		if (heading) {
			const level = heading[1]!.length;
			if (splitLevel === 0) splitLevel = level;
			if (level <= splitLevel) {
				if (current.heading !== null || current.lines.some((l) => l.trim())) sections.push(current);
				current = { heading: heading[2]!.trim(), level, lines: [] };
				continue;
			}
		}
		current.lines.push(line);
	}
	if (current.heading !== null || current.lines.some((l) => l.trim())) sections.push(current);
	return sections.map((s) => ({ heading: s.heading, level: s.level, body: s.lines.join('\n').trim() }));
}

/** The plugin writes its history under `## Cook History` (its default heading setting). */
const PLUGIN_HISTORY_HEADING = 'cook history';

export function isPluginHistoryHeading(heading: string | null): boolean {
	return heading !== null && heading.trim().toLowerCase() === PLUGIN_HISTORY_HEADING;
}

export function buildRecipeView(index: RecipeIndex, recipe: IndexedRecipe, locale: string, share?: ShareViewOptions): RecipeView {
	const plain = renderEnv(index, recipe, false, share);
	const timed = renderEnv(index, recipe, true, share);

	const instructionGroups: InstructionGroupView[] = recipe.instructionGroups.map((group) => ({
		heading: group.heading,
		headingLevel: group.heading === null ? 0 : group.headingLevel,
		steps: group.steps.map((step) => ({ html: renderMarkdown(step, timed) }))
	}));

	const history = share ? [] : cookHistoryView(index, recipe);
	const sections: RecipeSectionView[] = splitSections(recipe.trailingMd)
		// The plugin's generated body section repeats the frontmatter history:
		// hide it on the page when the history
		// shows. The note itself is not changed. A shared page never shows it.
		.filter((s) => (!share && history.length === 0) || !isPluginHistoryHeading(s.heading))
		.map((s) => ({
			heading: s.heading,
			level: s.level,
			html: s.body ? renderMarkdown(s.body, timed) : ''
		}));

	return {
		slug: recipe.slug,
		path: recipe.path,
		title: recipe.title,
		tags: recipe.tags,
		frontmatter: recipe.frontmatter,
		image: heroUrl(index, recipe, share),
		servings: recipe.servings,
		multiplier: recipe.multiplier,
		meta: recipe.meta,
		format: recipe.format,
		locale,
		introHtml: recipe.introMd ? renderMarkdown(recipe.introMd, plain) : '',
		ingredientGroups: recipe.ingredientGroups.map((group) => ({
			heading: group.heading,
			lines: group.lines.map((line) => ({
				raw: line.raw,
				html: renderInline(line.text, plain),
				parsed: line.parsed,
				joiner: line.joiner
			}))
		})),
		// A share shows the recipe's own lines only: expanding would leak other notes.
		listLines: share ? ownLinesOf(recipe) : expandedLinesOf(index, recipe),
		methodHtml: recipe.methodMd ? renderMarkdown(recipe.methodMd, timed) : '',
		instructionGroups,
		sections,
		warnings: recipe.warnings,
		history,
		// A share never lists other recipes.
		usedIn: share ? [] : index.usedIn(recipe.path).map((r) => ({ slug: r.slug, title: r.title })),
		modified: recipe.mtimeMs
	};
}

export function buildGalleryCard(index: RecipeIndex, recipe: IndexedRecipe): GalleryCard {
	return {
		...recipe.gallery,
		slug: recipe.slug,
		href: recipeHref(recipe.slug),
		image: heroUrl(index, recipe),
		totalTime: recipe.meta.times.total,
		servings: recipe.servings
	};
}

interface ViewCache {
	generation: number;
	gallery: GalleryPageData | null;
	recipes: Map<string, RecipeView>;
}

const caches = new WeakMap<RecipeIndex, ViewCache>();

function cacheFor(index: RecipeIndex): ViewCache {
	let cache = caches.get(index);
	if (!cache || cache.generation !== index.generation) {
		cache = { generation: index.generation, gallery: null, recipes: new Map() };
		caches.set(index, cache);
	}
	return cache;
}

export function galleryPageData(index: RecipeIndex, locale: string): GalleryPageData {
	const cache = cacheFor(index);
	if (!cache.gallery) {
		const recipes = index.all().map((recipe) => buildGalleryCard(index, recipe));
		cache.gallery = { recipes, tags: distinctTags(recipes), folders: distinctFolders(recipes), locale };
	}
	return cache.gallery;
}

/** The page data of one recipe, or null for an unknown slug. */
export function recipePageView(index: RecipeIndex, slug: string, locale: string): RecipeView | null {
	const cache = cacheFor(index);
	const cached = cache.recipes.get(slug);
	if (cached) return cached;
	const recipe = index.bySlug(slug);
	if (!recipe) return null;
	const view = buildRecipeView(index, recipe, locale);
	cache.recipes.set(slug, view);
	return view;
}
