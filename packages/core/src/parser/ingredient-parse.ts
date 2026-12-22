// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Parses a single raw ingredient line into a structured ParsedIngredient with
 * quantity, unit, name, inline note, and tags. Callers pass upstream's
 * IngredientParserOptions; the locale tables behind it are compiled in
 * vocabulary.ts and never threaded through call sites.
 */
import type { AlternateMeasure, ParsedIngredient } from "../types";
import type { RecipeBoxSettings } from "../settings/settings-types";
import { parseLeadingQuantity } from "./quantity-parse";
import type { IngredientUnitOptions } from "./ingredient-units";
import { getVocabulary, type ParseVocabulary } from "./vocabulary";
import { normalisePhrase } from "./phrase-normalise";
import { extractQualifiers } from "./ingredient-qualifiers";
import {
	stripListMarkers,
	extractInlineNotes,
	extractTrailingTags,
	stripMarkdownEmphasis,
	stripOf,
	normaliseName,
} from "./ingredient-clean";

export interface IngredientParserOptions extends IngredientUnitOptions {
	fillerWord?: string;
	preserveNameCase?: boolean;
	/**
	 * Fork addition: the recipe locale whose built-in tables sit under the user's
	 * mappings and filler words. Riding on upstream's options bag is what keeps
	 * every call site identical to upstream's, so syncs conflict only in here.
	 *
	 * Dishdown: required. The plugin made it optional and every entry point
	 * defaulted the options to {}, so a call site that forgot it parsed English
	 * with no type error. Pass BASE_LOCALE_ID ("en") to ask for English.
	 */
	locale: string;
}

export function ingredientParserOptions(
	settings: Pick<RecipeBoxSettings, "ingredientUnitSynonyms" | "ingredientFillerWord" | "ingredientPreserveNameCase" | "recipeLocale">,
): IngredientParserOptions {
	return {
		customSynonyms: settings.ingredientUnitSynonyms,
		fillerWord: settings.ingredientFillerWord,
		preserveNameCase: settings.ingredientPreserveNameCase,
		locale: settings.recipeLocale,
	};
}

export function vocabularyFor(options: IngredientParserOptions): ParseVocabulary {
	return getVocabulary(options.locale, options.customSynonyms);
}

/**
 * The user's filler words plus the locale's prepositions. A union, so clearing
 * upstream's field (which upstream documents as "strip nothing") still strips
 * the Portuguese "de": that word is part of the language, not a preference.
 */
function fillerWords(options: IngredientParserOptions, vocabulary: ParseVocabulary): string {
	return [options.fillerWord ?? "of", ...vocabulary.prepositions].filter(Boolean).join(",");
}

// A unit phrase ends at one of these even without a space: "1 cup/240 ml",
// "8 cups|1892 ml water", "3 lbs, trimmed beef".
const UNIT_TERMINATOR = /[,;:/|]/;

/**
 * Longest-first over whole words, compared through normalisePhrase, so
 * "colher de sopa", "C. Sopa" and "c sopa" all match one entry. Upstream
 * matches raw string prefixes instead; that cannot work here, because the
 * locale's keys are stored without accents and periods.
 */
export function consumeUnit(input: string, options: IngredientParserOptions): { unit: string; remaining: string } {
	// NFC so decomposed accents in recipe text slice at the offsets we measure.
	const rest = input.normalize("NFC");
	const { units } = vocabularyFor(options);

	const words: { text: string; end: number }[] = [];
	const wordPattern = /\S+/g;
	let match: RegExpExecArray | null;
	while (words.length < units.maxWords && (match = wordPattern.exec(rest)) !== null) {
		const cut = match[0].search(UNIT_TERMINATOR);
		const text = cut === -1 ? match[0] : match[0].slice(0, cut);
		if (text) words.push({ text, end: match.index + text.length });
		// A separator closes the phrase: "colher, sopa" is not "colher sopa".
		if (cut !== -1) break;
	}

	for (let count = words.length; count >= 1; count--) {
		const form = normalisePhrase(words.slice(0, count).map((w) => w.text).join(" "));
		const canonical = units.forms.get(form);
		if (canonical === undefined) continue;
		// Upstream's rule, kept: the bare letter "c" means cup, but "c." is the
		// start of abbreviations in other languages (French "c. a s."), so a
		// period after it never reads as cup. Limited to the cup meaning because
		// normalising drops the period: a user mapping for "c." itself must win.
		if (count === 1 && form === "c" && canonical === "cup" && words[0]!.text.endsWith(".")) continue;
		// The separator after a unit ("3 lbs, trimmed beef") would otherwise stay
		// at the front of the name. "/" and "|" are kept for the second measure.
		const remaining = rest.slice(words[count - 1]!.end).replace(/^[\s,;:]+/, "");
		return { unit: canonical, remaining };
	}

	return { unit: "", remaining: rest };
}

// Matches the separator between two measures: "125 g / 4 oz", "8 cups|1892 ml".
const ALT_SEPARATOR = /^\s*[/|]\s*/;

/**
 * Reads an optional second measure ("/ 4 oz") that follows the first unit. It
 * must be a number plus a recognised unit, so a stray slash in the name
 * ("1 can / tin of beans" or "2 g / some note") is left alone. Goes through
 * consumeUnit so custom unit synonyms apply to the second measure too.
 */
export function consumeAlternateMeasure(
	input: string,
	options: IngredientParserOptions
): { alt?: AlternateMeasure; remaining: string } {
	const sep = input.match(ALT_SEPARATOR);
	if (!sep) return { remaining: input };
	// No numerals: a spelled-out word is never a second measure.
	const { quantity, min, rest } = parseLeadingQuantity(input.slice(sep[0].length), {
		numerals: undefined,
		locale: options.locale,
		unitAfter: (after) => consumeUnit(after, options).unit,
	});
	if (quantity === null) return { remaining: input };
	const { unit, remaining } = consumeUnit(rest, options);
	if (!unit) return { remaining: input };
	// "125-150 g / 4-5 oz": keep the lower bound, or a rescale would drop it.
	const alt: AlternateMeasure = { quantity, unit };
	if (min !== undefined) alt.quantityMin = min;
	return { alt, remaining };
}

export function parseIngredientLine(line: string, options: IngredientParserOptions): ParsedIngredient | null {
	const raw = line;
	const vocabulary = vocabularyFor(options);
	const fillers = fillerWords(options, vocabulary);

	let text = stripListMarkers(line);
	if (!text) return null;

	text = stripMarkdownEmphasis(text);

	const { cleaned: afterTags, tags } = extractTrailingTags(text);
	text = afterTags;

	const { cleaned: afterNotes, note } = extractInlineNotes(text);
	text = afterNotes;

	const { quantity, min, rest: afterQty } = parseLeadingQuantity(text, {
		numerals: vocabulary.numerals,
		locale: options.locale,
		unitAfter: (after) => consumeUnit(stripOf(after, fillers), options).unit,
	});
	text = stripOf(afterQty, fillers);

	const { unit, remaining: afterUnit } = consumeUnit(text, options);
	// Only look for a second measure when the first had a unit, so a bare
	// "1 / 2 ..." is not mistaken for "1 <unit> / 2 <unit>".
	const { alt, remaining: afterAlt } = unit ? consumeAlternateMeasure(afterUnit, options) : { alt: undefined, remaining: afterUnit };
	text = stripOf(afterAlt, fillers);

	// Strip trailing punctuation
	text = text.replace(/[,;:.]+$/, "").trim();

	// Dishdown (#36): read before normaliseName, so the target keeps its case.
	const refTarget = !unit && !alt ? recipeRefTarget(text) : null;

	// Qualifiers move to the note so the grocery list merges on what is bought,
	// while the recipe view still shows how to prepare it.
	const split = extractQualifiers(normaliseName(text, options.preserveNameCase), vocabulary.qualifiers);
	// Lifting a leading qualifier can expose the preposition that followed it, so
	// "q.b. de sal" would otherwise be left as an ingredient named "de sal". This
	// is the same dangling-separator cleanup extractQualifiers does for commas,
	// done here because only the caller knows the locale's prepositions.
	const name = stripOf(split.name, fillers);
	if (!name) return null;

	const notes = [note, ...split.qualifiers].filter((n): n is string => !!n);

	const result: ParsedIngredient = { quantity, unit, name, note: notes.length > 0 ? notes.join(", ") : null, tags, raw };
	// Optional fields are only set when present so existing callers and
	// toEqual comparisons on plain ingredients are unaffected.
	if (min !== undefined) result.quantityMin = min;
	if (alt) result.alt = alt;
	if (refTarget !== null) {
		const batches = quantity ?? 1;
		if (batches > 0 && Number.isFinite(batches)) result.recipeRef = { target: refTarget, batches };
	}
	return result;
}

// One whole wiki-link, not an embed: [[target]], [[target|alias]], [[target#heading]].
// No `.`, so a stray "\r" cannot end up inside the target.
const RECIPE_REF_RE = /^\[\[([^\]|#\r\n]+)(?:#[^\]|\r\n]*)?(?:\|[^\]\r\n]*)?\]\]$/;

function recipeRefTarget(text: string): string | null {
	const m = RECIPE_REF_RE.exec(text.trim());
	const target = m?.[1]?.trim();
	return target ? target : null;
}
