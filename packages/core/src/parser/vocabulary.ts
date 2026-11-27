// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Compiles the built-in English units, a selected locale's vocabulary and the
 * user's unit mappings into the lookup tables the parser needs. Callers never
 * see this: they pass upstream's IngredientParserOptions and the parser asks
 * here for the compiled tables.
 */
import { UNIT_SYNONYMS } from "./ingredient-units";
import { BASE_LOCALE_ID, getLocale, localeOptions } from "./locales";
import { EN_QUALIFIERS } from "./locales/en-qualifiers";
import { normalisePhrase } from "./phrase-normalise";
import { parseUnitMappings } from "./unit-aliases";

/** Normalised phrase to the text shown to the user. */
export interface PhraseTable {
	forms: Map<string, string>;
	/** Longest phrase in words, so matchers know how far ahead to look. */
	maxWords: number;
}

/** Normalised phrase to its numeric value. */
export interface NumeralTable {
	forms: Map<string, number>;
	maxWords: number;
}

export interface ParseVocabulary {
	units: PhraseTable;
	/** Size and preparation words moved out of the name and into the note. */
	qualifiers: PhraseTable;
	numerals: NumeralTable;
	/**
	 * The locale's own prepositions only. The parser strips these together with
	 * the user's filler words; rescaling restores only these, because a dropped
	 * English "of" reads fine and a dropped Portuguese "de" does not.
	 */
	prepositions: readonly string[];
}

/** Builds a table from layers, highest precedence first. */
function buildTable(layers: Record<string, string>[]): PhraseTable {
	const forms = new Map<string, string>();
	for (const layer of layers) {
		for (const [form, value] of Object.entries(layer)) {
			const key = normalisePhrase(form);
			if (key && !forms.has(key)) forms.set(key, value);
		}
	}

	let maxWords = 1;
	for (const key of forms.keys()) maxWords = Math.max(maxWords, key.split(" ").length);

	return { forms, maxWords };
}

/** User mappings, then the locale, then English minus what the locale suppresses. */
export function compileUnitTable(localeId: string, customSynonyms: string): PhraseTable {
	const locale = getLocale(localeId);
	const suppressed = new Set((locale?.suppress ?? []).map((form) => normalisePhrase(form)));

	const english: Record<string, string> = {};
	for (const [form, unit] of Object.entries(UNIT_SYNONYMS)) {
		if (!suppressed.has(normalisePhrase(form))) english[form] = unit;
	}

	return buildTable([parseUnitMappings(customSynonyms), locale?.forms ?? {}, english]);
}

export function compileQualifierTable(localeId: string): PhraseTable {
	// English has no RecipeLocale entry; its list is not inherited by other locales.
	const qualifiers = localeId === BASE_LOCALE_ID ? EN_QUALIFIERS : (getLocale(localeId)?.qualifiers ?? []);
	// A qualifier maps to itself: the original wording is what lands in the note.
	return buildTable([Object.fromEntries(qualifiers.map((q) => [q, q]))]);
}

export function compileNumeralTable(localeId: string): NumeralTable {
	const forms = new Map<string, number>();
	let maxWords = 1;
	for (const [word, value] of Object.entries(getLocale(localeId)?.numerals ?? {})) {
		const key = normalisePhrase(word);
		if (!key) continue;
		forms.set(key, value);
		maxWords = Math.max(maxWords, key.split(" ").length);
	}
	return { forms, maxWords };
}

export function compileVocabulary(localeId: string, customSynonyms: string): ParseVocabulary {
	// Dishdown: an unknown or wrongly cased id ("pt-pt", "") used to give the
	// English base tables with no error (CLAUDE.md trap "Silent English").
	if (localeId !== BASE_LOCALE_ID && getLocale(localeId) === null) {
		throw new Error(`Unknown recipe locale "${localeId}". Known: ${Object.keys(localeOptions()).join(", ")}.`);
	}
	return {
		units: compileUnitTable(localeId, customSynonyms),
		qualifiers: compileQualifierTable(localeId),
		numerals: compileNumeralTable(localeId),
		prepositions: getLocale(localeId)?.prepositions ?? [],
	};
}

// Every ingredient line on every surface asks for a vocabulary, but the two
// inputs change only when the user edits settings. One slot is enough: nothing
// holds two settings objects at once, and a stale entry costs one recompile.
let cached: { localeId: string; customSynonyms: string; vocabulary: ParseVocabulary } | null = null;

export function getVocabulary(localeId: string, customSynonyms = ""): ParseVocabulary {
	if (cached && cached.localeId === localeId && cached.customSynonyms === customSynonyms) {
		return cached.vocabulary;
	}
	const vocabulary = compileVocabulary(localeId, customSynonyms);
	cached = { localeId, customSynonyms, vocabulary };
	return vocabulary;
}
