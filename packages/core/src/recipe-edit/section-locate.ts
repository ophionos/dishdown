// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Finds the editable sections of a note body (LF lines, frontmatter removed).
 *
 * Dishdown changes against the plugin:
 * - Fence-aware (CLAUDE.md: in-place rewrites must be). A heading or a
 *   thematic break inside a code block is never a section boundary.
 * - RecipeMD notes have sections too: the
 *   ingredient block between the first two breaks, and the method from the
 *   closing break to the next heading of level 2 or above.
 * - The reader (the recipe page) is fence-blind in places. When the editor
 *   and the reader would see a section in different places, the section is
 *   `unsafe`: the editor leaves it to the Markdown editor.
 */
import { findHeadingIndex } from "../parser/recipe-heading-search";
import { findRecipeMdIngredients } from "../parser/recipemd-sections";
import { markFencedLines } from "../parser/code-fence";
import { notesHeadingWords } from "../parser/locales";
import { splitBodyAroundIngredients } from "../parser/recipe-ingredient-groups";
import { RECIPEMD_SECTION_LEVEL } from "../parser/recipe-instruction-groups";

export const HEADING_RE = /^(#{1,6})\s+(.+?)(?:\s+#+)?$/;
const THEMATIC_BREAK = /^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/;

export interface SectionSpan {
	/** The heading line, or -1 for a RecipeMD block (it has no heading). */
	headingIdx: number;
	/** First line after the heading or after the opening break. */
	start: number;
	/** Heading level; RECIPEMD_SECTION_LEVEL for a RecipeMD block. */
	level: number;
	/** Exclusive: the next boundary line, or lines.length. */
	end: number;
	/** True when the reader would place this section elsewhere. */
	unsafe: boolean;
}

export interface NoteSections {
	format: "heading" | "recipemd" | "none";
	ingredients: SectionSpan | null;
	steps: SectionSpan | null;
	notes: SectionSpan | null;
}

export interface SectionHeadings {
	ingredients: string;
	steps: string;
	notes: string;
}

/** The first line at or after `from` that ends a section of `level`: a heading not deeper. */
function sectionEnd(lines: string[], from: number, level: number, fenced: readonly boolean[]): number {
	for (let i = from; i < lines.length; i++) {
		if (fenced[i]) continue;
		const m = lines[i]!.match(HEADING_RE);
		if (m && m[1]!.length <= level) return i;
	}
	return lines.length;
}

/**
 * `readerFindsIt`: the recipe page locates this heading too (ingredients and
 * instructions, not notes: the page renders everything after the method as
 * Markdown). Its search does not skip fences, so a fenced line with the same
 * heading name above the real one would move the section for the page.
 */
export function locateSection(
	lines: string[],
	headingName: string,
	fenced: readonly boolean[] = markFencedLines(lines),
	readerFindsIt = true,
): SectionSpan | null {
	const { index, level } = findHeadingIndex(lines, headingName, fenced);
	if (index < 0) return null;
	const unsafe = readerFindsIt && findHeadingIndex(lines, headingName).index !== index;
	return { headingIdx: index, start: index + 1, level, end: sectionEnd(lines, index + 1, level, fenced), unsafe };
}

/**
 * Dishdown (#185): the notes section under the configured word or any locale's word
 * ("Notes", "Notas"), case-insensitive, so a note keeps its notes whatever language
 * wrote them. With two such headings, the first one in the note is the section.
 */
function locateNotes(lines: string[], configured: string, fenced: readonly boolean[]): SectionSpan | null {
	let first: SectionSpan | null = null;
	const words = [configured, ...notesHeadingWords()];
	const seen = new Set<string>();
	for (const word of words) {
		const key = word.trim().toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		const span = locateSection(lines, word, fenced, false);
		if (span && (!first || span.headingIdx < first.headingIdx)) first = span;
	}
	return first;
}

function firstBreaks(lines: string[], fenced: readonly boolean[]): number[] {
	const breaks: number[] = [];
	for (let i = 0; i < lines.length && breaks.length < 2; i++) {
		if (!fenced[i] && THEMATIC_BREAK.test(lines[i]!)) breaks.push(i);
	}
	return breaks;
}

/** Every section of the body. `lines` is `body.split("\n")` of an LF body. */
export function locateSections(lines: string[], headings: SectionHeadings): NoteSections {
	const fenced = markFencedLines(lines);
	const notes = locateNotes(lines, headings.notes, fenced);
	const body = lines.join("\n");
	const reader = splitBodyAroundIngredients(body, headings.ingredients);
	if (!reader.isRecipeMd) {
		const ingredients = locateSection(lines, headings.ingredients, fenced);
		const steps = locateSection(lines, headings.steps, fenced);
		return { format: ingredients || steps ? "heading" : "none", ingredients, steps, notes };
	}

	// RecipeMD. The reader's range is fence-blind; the editor's is not.
	const range = findRecipeMdIngredients(lines)!;
	const breaks = firstBreaks(lines, fenced);
	const closed = range.end < lines.length;
	const agrees = breaks[0] === range.start - 1 && (closed ? breaks[1] === range.end : breaks.length === 1);
	const ingredients: SectionSpan = {
		headingIdx: -1,
		start: range.start,
		level: RECIPEMD_SECTION_LEVEL,
		end: range.end,
		unsafe: !agrees,
	};
	let steps: SectionSpan | null = null;
	if (closed) {
		const start = range.end + 1;
		steps = {
			headingIdx: -1,
			start,
			level: RECIPEMD_SECTION_LEVEL,
			end: sectionEnd(lines, start, RECIPEMD_SECTION_LEVEL, fenced),
			unsafe: !agrees,
		};
	}
	return { format: "recipemd", ingredients, steps, notes };
}

/** The section's exact text, heading included. Used as the conflict-detection snapshot. */
export function sectionText(lines: string[], span: SectionSpan): string {
	const from = span.headingIdx >= 0 ? span.headingIdx : span.start;
	// A RecipeMD block carries its boundaries in the snapshot, so a moved break is a conflict.
	const before = span.headingIdx >= 0 ? "" : `${lines[span.start - 1] ?? ""}\n`;
	return before + lines.slice(from, span.end).join("\n");
}
