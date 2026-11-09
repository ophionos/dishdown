// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Pure string transform that applies section edits to a note's raw content.
 * Runs inside the per-note write queue at save time, so it re-locates every
 * section in the CURRENT content and refuses to write if a dirty section no
 * longer matches the snapshot taken at load (the note changed while the form
 * was open, e.g. in Obsidian or a sync tool). Sections the user did not change
 * are never touched, which keeps untouched content byte-identical.
 *
 * Dishdown changes against the plugin:
 * - Line endings are kept per line. The plugin turned a mixed file into all
 *   CRLF; here only the new lines take the note's dominant ending.
 * - RecipeMD sections (no heading) are replaced between their breaks, and a
 *   missing RecipeMD method is added after a new closing break.
 * - Sections are located fence-aware (section-locate.ts).
 */
import type { ImportedGroup } from "../importer/recipe-extract-types";
import { splitFrontmatter } from "../parser/recipe-frontmatter-strip";
import { locateSections, sectionText, type NoteSections, type SectionHeadings, type SectionSpan } from "./section-locate";
import { renderGroups, type SectionStyle } from "./section-render";
import { isSectionEligible } from "./section-eligibility";

export type SectionKind = "ingredients" | "steps" | "notes";

export interface SectionEdit {
	kind: SectionKind;
	/** Load-time section text, or null if the section did not exist. */
	snapshot: string | null;
	/** Ingredients and steps. */
	groups?: ImportedGroup[] | undefined;
	style: SectionStyle;
	/** Notes: raw Markdown below the heading. */
	notesText?: string | undefined;
}

export type ApplyResult = { kind: "ok"; content: string } | { kind: "conflict" };

interface Located {
	edit: SectionEdit;
	span: SectionSpan;
}

/**
 * Body lines without their "\r", and which of them had one. New lines are
 * written with the note's dominant ending.
 */
class Lines {
	readonly text: string[];
	private cr: (boolean | null)[];
	constructor(body: string) {
		const parts = body.split("\n");
		this.text = parts.map((p) => (p.endsWith("\r") ? p.slice(0, -1) : p));
		this.cr = parts.map((p) => p.endsWith("\r"));
	}
	splice(at: number, remove: number, insert: string[]): void {
		this.text.splice(at, remove, ...insert);
		this.cr.splice(at, remove, ...insert.map(() => null));
	}
	join(crlf: boolean): string {
		const last = this.text.length - 1;
		return this.text
			.map((line, i) => {
				const cr = this.cr[i];
				// The line after the final "\n" has no ending of its own.
				const withCr = cr === null ? crlf && i !== last : cr;
				return withCr ? `${line}\r` : line;
			})
			.join("\n");
	}
}

function trailingBlankCount(lines: string[], span: SectionSpan): number {
	let n = 0;
	for (let i = span.end - 1; i >= span.start && lines[i]!.trim() === ""; i--) n++;
	return n;
}

function leadingBlankCount(lines: string[], span: SectionSpan): number {
	let n = 0;
	for (let i = span.start; i < span.end && lines[i]!.trim() === ""; i++) n++;
	return n;
}

function bodyOf(edit: SectionEdit, level: number): string[] {
	if (edit.kind === "notes") {
		const text = (edit.notesText ?? "").replace(/^\n+|\n+$/g, "");
		return text === "" ? [] : text.split("\n");
	}
	return renderGroups(edit.groups ?? [], level, edit.style);
}

/**
 * Replacement lines for the whole span (heading included when it has one).
 * Dishdown: the blank lines after the heading or break are kept as they were
 * (the plugin always wrote one), so an unchanged save is byte-identical. A
 * RecipeMD block keeps at least one, so a list never touches its break.
 */
function renderEdit(edit: SectionEdit, lines: string[], span: SectionSpan, trailing: number): string[] {
	const leading = leadingBlankCount(lines, span);
	const empty = leading === span.end - span.start;
	const lead = empty ? 1 : span.headingIdx >= 0 ? leading : Math.max(1, leading);
	const head = span.headingIdx >= 0 ? [lines[span.headingIdx]!] : [];
	return [...head, ...Array<string>(lead).fill(""), ...bodyOf(edit, span.level), ...Array<string>(trailing).fill("")];
}

function newSectionLines(edit: SectionEdit, headings: SectionHeadings): string[] {
	return [`## ${headings[edit.kind]}`, "", ...bodyOf(edit, 2)];
}

/** Inserts a block at idx, keeping one blank line between it and its neighbours. */
function insertBlock(lines: Lines, idx: number, block: string[]): void {
	const text = lines.text;
	if (idx >= text.length) {
		// End of file: drop the trailing blank lines (the last one stands for the
		// final newline), add a separator, the block, and a fresh final newline.
		let keep = text.length;
		while (keep > 0 && text[keep - 1]!.trim() === "") keep--;
		lines.splice(keep, text.length - keep, [...(keep > 0 ? [""] : []), ...block, ""]);
		return;
	}
	const needsLeadBlank = idx > 0 && text[idx - 1]!.trim() !== "";
	lines.splice(idx, 0, [...(needsLeadBlank ? [""] : []), ...block, ""]);
}

function insertionIndex(kind: SectionKind, s: NoteSections, length: number): number {
	if (kind === "ingredients") {
		if (!s.steps) return length;
		return s.steps.headingIdx >= 0 ? s.steps.headingIdx : s.steps.start;
	}
	if (kind === "steps") return s.ingredients ? s.ingredients.end : length;
	// Notes go after Steps (or after Ingredients when there are no steps).
	if (s.steps) return s.steps.end;
	if (!s.ingredients) return length;
	// A RecipeMD block ends at its closing break, which belongs before the notes.
	return s.ingredients.headingIdx >= 0 ? s.ingredients.end : length;
}

/**
 * `headings` carries all three configured names (not just the edited ones):
 * inserting a missing section anchors on its neighbours, which may be
 * sections the user did not touch.
 */
export function applySectionEdits(raw: string, edits: SectionEdit[], headings: SectionHeadings): ApplyResult {
	if (edits.length === 0) return { kind: "ok", content: raw };

	const crlf = raw.includes("\r\n");
	const { frontmatter: head, body } = splitFrontmatter(raw);
	const lines = new Lines(body);
	const located = locateSections(lines.text, headings);

	const present: Located[] = [];
	const missing: SectionEdit[] = [];
	for (const edit of edits) {
		const span = located[edit.kind];
		if (edit.snapshot === null) {
			// Loaded as missing; if it exists now someone else created it.
			if (span) return { kind: "conflict" };
			missing.push(edit);
		} else {
			if (!span || span.unsafe || sectionText(lines.text, span) !== edit.snapshot) return { kind: "conflict" };
			// The form never offers an ineligible list section; a request that edits
			// one anyway would flatten its prose, so it is refused like a conflict.
			if (edit.kind !== "notes" && !isSectionEligible(lines.text, span)) return { kind: "conflict" };
			present.push({ edit, span });
		}
	}

	// Bottom-up so each replacement leaves the earlier spans' indices valid.
	present.sort((a, b) => b.span.start - a.span.start);
	for (let i = 1; i < present.length; i++) {
		// Nested sections (e.g. Notes written as a ### under Steps) would be
		// replaced twice; refuse rather than guess.
		const upper = present[i]!.span;
		const lower = present[i - 1]!.span;
		if (upper.end > (lower.headingIdx >= 0 ? lower.headingIdx : lower.start)) return { kind: "conflict" };
	}
	for (const { edit, span } of present) {
		let trailing = trailingBlankCount(lines.text, span);
		// Keep a separator before the next heading or break even if the original had none.
		if (span.end < lines.text.length) trailing = Math.max(trailing, 1);
		const from = span.headingIdx >= 0 ? span.headingIdx : span.start;
		// An all-blank section: its blanks are the lead, not the trailing run.
		if (trailing === span.end - span.start) trailing = span.end < lines.text.length ? 1 : 0;
		lines.splice(from, span.end - from, renderEdit(edit, lines.text, span, trailing));
	}

	// Insert in document order so each later insertion can anchor on the earlier one.
	for (const kind of ["ingredients", "steps", "notes"] as const) {
		const edit = missing.find((e) => e.kind === kind);
		if (!edit) continue;
		const now = locateSections(lines.text, headings);
		if (now.format === "recipemd" && kind === "steps") {
			// An ingredients-only RecipeMD note: the method goes after a closing break.
			insertBlock(lines, now.ingredients!.end, ["---", "", ...bodyOf(edit, 2)]);
		} else {
			insertBlock(lines, insertionIndex(kind, now, lines.text.length), newSectionLines(edit, headings));
		}
	}

	return { kind: "ok", content: head + lines.join(crlf) };
}
