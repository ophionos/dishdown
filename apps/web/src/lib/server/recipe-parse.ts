/**
 * Parses one recipe file with core, once, into the shape the index keeps.
 * The flow follows the plugin's recipe-export-data.ts (the same steps its
 * recipe view takes): strip frontmatter, resolve the hero image, drop the
 * title heading and the hero embed, split around the ingredients, then split
 * the rest around the instructions.
 *
 * The text is normalised to LF first. Every field is then the same for a CRLF
 * file as for its LF twin, and no field carries a "\r". This is a read path
 * only; nothing here writes the file back.
 */
import {
	buildGalleryItem,
	findValue,
	frontmatterTags,
	getRecipeMetaAliases,
	ingredientJoiner,
	ingredientParserOptions,
	parseFrontmatter,
	parseIngredientLine,
	readRecipeMultiplier,
	resolveHeroImageValue,
	splitBodyAroundIngredients,
	splitBodyAroundInstructions,
	stripRedundantBodyContent,
	toLf,
	toNumber,
	type GalleryItem,
	type InstructionGroup,
	type ParsedIngredient,
	type RecipeBoxSettings,
	type RecipeMeta
} from '@dishdown/core';
import type { CodedMessage } from '../error-codes.ts';

/**
 * A setting core does not carry yet. The plugin's default: the note body is
 * cleaned (title heading and hero embed removed, because the page shows them
 * separately). The instructions heading is `settings.instructionsHeading`,
 * which the structured editor uses too.
 */
export const CLEAN_NOTE_BODY = true;

export interface ParsedIngredientLine {
	/** The source line, list marker included, LF-normalised. */
	raw: string;
	/** The line's Markdown without the list marker or a task checkbox. */
	text: string;
	/** Base amounts: the frontmatter multiplier is NOT applied. Null when the line does not parse to a name. */
	parsed: ParsedIngredient | null;
	/** The preposition between unit and name ("de"), for formatScaledIngredient. */
	joiner: string;
}

export interface ParsedRecipe {
	path: string;
	title: string;
	frontmatter: Record<string, unknown>;
	tags: string[];
	/** The raw hero image value (frontmatter, else first body image), unresolved. */
	heroValue: string | null;
	meta: RecipeMeta;
	servings: number | null;
	multiplier: number;
	format: 'recipemd' | 'heading' | 'none';
	introMd: string;
	ingredientGroups: { heading: string | null; lines: ParsedIngredientLine[] }[];
	/** Prose between the ingredients and the steps, or a method with no list markers. */
	methodMd: string;
	instructionGroups: InstructionGroup[];
	/** Everything after the method (## Notas, ## Notes, ...). */
	trailingMd: string;
	warnings: CodedMessage[];
	gallery: GalleryItem;
}

/** "Sobremesas/Arroz doce.md" -> "Arroz doce", like Obsidian's TFile.basename. */
export function titleFromPath(path: string): string {
	const name = path.slice(path.lastIndexOf('/') + 1);
	return name.replace(/\.md$/i, '').normalize('NFC');
}

const THEMATIC_BREAK_RE = /^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/;
const LIST_MARKER_RE = /^\s*(?:[-*+]|\d+\.)\s+(?:\[[ x?]\]\s+)?/i;

/** Drops trailing blank lines and a trailing thematic break (RecipeMD's opening divider). */
function trimTrailingBreak(markdown: string): string {
	const lines = markdown.split('\n');
	while (lines.length > 0 && (lines.at(-1)!.trim() === '' || THEMATIC_BREAK_RE.test(lines.at(-1)!))) lines.pop();
	return lines.join('\n').trim();
}

export function parseRecipeText(
	path: string,
	rawText: string,
	settings: RecipeBoxSettings,
	modified: number
): ParsedRecipe {
	const text = toLf(rawText);
	const title = titleFromPath(path);
	const warnings: CodedMessage[] = [];

	const fm = parseFrontmatter(text);
	if (fm.error) {
		warnings.push({
			message: `The frontmatter is not valid YAML, so its fields are not used: ${fm.error}`,
			code: 'frontmatterUnreadable',
			params: { detail: fm.error }
		});
	}
	const frontmatter = fm.data;
	const tags = frontmatterTags(frontmatter);

	const heroValue = resolveHeroImageValue(frontmatter, fm.body, settings);
	const body = stripRedundantBodyContent(fm.body, {
		cleanNoteBody: CLEAN_NOTE_BODY,
		title,
		...(heroValue ? { imageValue: heroValue } : {})
	});

	const ingredients = splitBodyAroundIngredients(body, settings.ingredientsHeading);
	const instructions = splitBodyAroundInstructions(ingredients.after, settings.instructionsHeading, ingredients.isRecipeMd);
	const format = ingredients.isRecipeMd ? 'recipemd' : ingredients.groups.length > 0 ? 'heading' : 'none';

	const parserOptions = ingredientParserOptions(settings);
	const ingredientGroups = ingredients.groups.map((group) => ({
		heading: group.heading,
		lines: group.lines.map((line): ParsedIngredientLine => {
			const parsed = parseIngredientLine(line, parserOptions);
			const usable = parsed && parsed.name ? parsed : null;
			return {
				raw: line,
				text: line.replace(LIST_MARKER_RE, ''),
				parsed: usable,
				joiner: usable ? ingredientJoiner(line, usable, parserOptions) : ''
			};
		})
	}));

	const servings = toNumber(findValue(frontmatter, getRecipeMetaAliases(settings).servings));
	const ingredientNames = ingredientGroups
		.flatMap((group) => group.lines.map((line) => (line.parsed?.name ?? line.text).trim()))
		.filter((name) => name !== '');
	const gallery = buildGalleryItem({ path, title, tags, frontmatter, modified, ingredients: ingredientNames }, settings);

	return {
		path,
		title,
		frontmatter,
		tags,
		heroValue,
		meta: gallery.meta,
		servings,
		multiplier: readRecipeMultiplier(frontmatter),
		format,
		introMd: trimTrailingBreak(ingredients.before),
		ingredientGroups,
		methodMd: trimTrailingBreak(instructions.before),
		instructionGroups: instructions.groups,
		trailingMd: instructions.after.trim(),
		warnings,
		gallery
	};
}
