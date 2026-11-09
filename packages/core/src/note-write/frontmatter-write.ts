/**
 * Changes top-level frontmatter keys of a note and leaves every other byte as
 * it was (DESIGN.md §11 step 6a).
 *
 * The `yaml` package does not round-trip every note: measured on the §12
 * corpus, 2 of 71 blocks lose a trailing space after an empty value
 * (`type: `). So the block is never re-serialised as a whole. Only the lines
 * of a changed key are replaced; a new key is added at the end of the block.
 * The body after the block is never touched, so no fence awareness is needed.
 *
 * The result is checked: the new block must parse, the changed keys must read
 * back as the values given, and every other key must read as before.
 * Otherwise `FrontmatterWriteError` is thrown and nothing should be written.
 */
import { parse, stringify } from "yaml";
import { splitFrontmatter } from "../parser/recipe-frontmatter-strip";
import { stripBom } from "../frontmatter";

export class FrontmatterWriteError extends Error {}

/** Key -> new value. `undefined` removes the key. */
export type FrontmatterEdits = Readonly<Record<string, unknown>>;

/** A top-level `key:` line: not indented, not a list item, not a comment. */
const KEY_LINE = /^(?![\s#-])("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^:\r\n]+?)[ \t]*:(?:[ \t]|\r?\n|$)/;
/** A line that continues the previous key: indented, or a list item at column 0. */
// Each line still ends with its own "\n", and `$` without /m matches only at
// the end of the string, so the line break is matched explicitly.
const CONTINUATION = /^(?:[ \t]|-(?:[ \t]|\r?\n|$))/;

function unquoteKey(raw: string): string {
	if (raw.startsWith('"')) return JSON.parse(raw) as string;
	if (raw.startsWith("'")) return raw.slice(1, -1).replace(/''/g, "'");
	return raw.trim();
}

/** Lines with their own line endings, so untouched lines stay byte-identical. */
function splitKeepEnds(text: string): string[] {
	return text === "" ? [] : (text.match(/[^\n]*\n|[^\n]+$/g) ?? []);
}

interface KeyBlock {
	key: string;
	start: number;
	/** Exclusive. */
	end: number;
}

function keyBlocks(lines: readonly string[]): KeyBlock[] {
	const blocks: KeyBlock[] = [];
	for (let i = 0; i < lines.length; i++) {
		const m = KEY_LINE.exec(lines[i]!);
		if (!m) continue;
		let end = i + 1;
		while (end < lines.length && CONTINUATION.test(lines[end]!)) end++;
		blocks.push({ key: unquoteKey(m[1]!), start: i, end });
		i = end - 1;
	}
	return blocks;
}

function serialiseKey(key: string, value: unknown, eol: string): string {
	const text = stringify({ [key]: value }, { lineWidth: 0 });
	return eol === "\n" ? text : text.replace(/\n/g, eol);
}

function isMapping(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sameValue(a: unknown, b: unknown): boolean {
	return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Returns the note with the edits applied to its frontmatter. A note without
 * frontmatter gets a new block. Keeps a UTF-8 BOM and the note's line endings.
 */
export function setFrontmatterKeys(text: string, edits: FrontmatterEdits): string {
	const bom = text.charCodeAt(0) === 0xfeff ? "﻿" : "";
	const note = stripBom(text);
	const { frontmatter, body } = splitFrontmatter(note);
	const eol = (frontmatter || note).includes("\r\n") ? "\r\n" : "\n";

	let opening = `---${eol}`;
	let closing = `---${eol}`;
	let inner = "";
	if (frontmatter) {
		const openEnd = frontmatter.indexOf("\n") + 1;
		// splitFrontmatter ends the block after the closing line, so the last
		// "\n---" in it starts the closing line.
		const closeStart = frontmatter.lastIndexOf("\n---") + 1;
		opening = frontmatter.slice(0, openEnd);
		inner = closeStart > openEnd ? frontmatter.slice(openEnd, closeStart) : "";
		closing = frontmatter.slice(Math.max(closeStart, openEnd));
	}

	let before: Record<string, unknown> = {};
	try {
		const parsed: unknown = inner.trim() ? parse(inner) : {};
		if (parsed !== null && parsed !== undefined && !isMapping(parsed)) {
			throw new FrontmatterWriteError("The frontmatter is not a mapping of keys.");
		}
		before = (parsed ?? {}) as Record<string, unknown>;
	} catch (e) {
		if (e instanceof FrontmatterWriteError) throw e;
		throw new FrontmatterWriteError(`The frontmatter does not parse: ${e instanceof Error ? e.message : String(e)}`);
	}

	const lines = splitKeepEnds(inner);
	// The last line must end with a line break before anything is added after it.
	if (lines.length > 0 && !lines[lines.length - 1]!.endsWith("\n")) lines[lines.length - 1] += eol;

	const blocks = keyBlocks(lines);
	const replace = new Map<number, { end: number; text: string }>();
	const appended: string[] = [];
	for (const [key, value] of Object.entries(edits)) {
		const matches = blocks.filter((b) => b.key === key);
		if (matches.length > 1) throw new FrontmatterWriteError(`The key "${key}" appears more than once.`);
		const block = matches[0];
		const textOut = value === undefined ? "" : serialiseKey(key, value, eol);
		if (block) replace.set(block.start, { end: block.end, text: textOut });
		else if (value !== undefined) appended.push(textOut);
	}

	let out = "";
	for (let i = 0; i < lines.length; i++) {
		const r = replace.get(i);
		if (r) {
			out += r.text;
			i = r.end - 1;
		} else {
			out += lines[i];
		}
	}
	out += appended.join("");

	// Read the result back before anyone writes it.
	let after: unknown;
	try {
		after = out.trim() ? parse(out) : {};
	} catch (e) {
		throw new FrontmatterWriteError(`The new frontmatter does not parse: ${e instanceof Error ? e.message : String(e)}`);
	}
	const afterMap = isMapping(after) ? after : {};
	for (const key of new Set([...Object.keys(before), ...Object.keys(edits)])) {
		const expected = Object.hasOwn(edits, key) ? edits[key] : before[key];
		const actual = afterMap[key];
		if (expected === undefined ? Object.hasOwn(afterMap, key) : !sameValue(actual, expected)) {
			throw new FrontmatterWriteError(`The key "${key}" did not read back as written.`);
		}
	}

	if (!frontmatter && out === "") return text;
	return `${bom}${opening}${out}${closing}${body}`;
}
