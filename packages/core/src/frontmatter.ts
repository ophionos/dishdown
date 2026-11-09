/**
 * Reads a note's YAML frontmatter from its text. This replaces Obsidian's
 * metadata cache (`CachedMetadata.frontmatter`, `getAllTags`) for the code
 * ported from obsidian-recipebox (DESIGN.md §5).
 *
 * The block boundary comes from `splitFrontmatter`, the same function the
 * parser uses to strip it, so the two can never disagree about where the body
 * starts. Both LF and CRLF notes work.
 */
import { parse } from "yaml";
import { splitFrontmatter } from "./parser/recipe-frontmatter-strip";

export interface ParsedFrontmatter {
	/** The parsed YAML mapping. `{}` when there is no block, or it is not a mapping. */
	data: Record<string, unknown>;
	/** The raw block including both delimiters, byte for byte, or "" when absent. */
	frontmatter: string;
	/** Everything after the block. */
	body: string;
	/** The YAML error message when the block does not parse. `data` is then `{}`. */
	error: string | null;
}

/** The YAML between the two `---` lines of a block from `splitFrontmatter`. */
function innerYaml(block: string): string {
	// splitFrontmatter ends the block at the first "\n---" after the opening
	// line, plus that line's ending, so the last "\n---" in it is the closing one.
	const start = block.indexOf("\n") + 1;
	const end = block.lastIndexOf("\n---");
	if (start <= 0 || end < start) return "";
	return block.slice(start, end).replace(/\r$/, "");
}

/** Removes one leading UTF-8 byte order mark, as TextDecoder does. */
export function stripBom(text: string): string {
	return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function isMapping(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Splits a note into its frontmatter block and body, and parses the block.
 * Never throws: invalid YAML gives `data: {}` and the message in `error`.
 */
export function parseFrontmatter(text: string): ParsedFrontmatter {
	// Obsidian read notes through TextDecoder, which drops a UTF-8 BOM. Node's
	// readFileSync(path, "utf8") keeps it, and the BOM hides the opening "---".
	const { frontmatter, body } = splitFrontmatter(stripBom(text));
	if (!frontmatter) return { data: {}, frontmatter, body, error: null };
	try {
		const value: unknown = parse(innerYaml(frontmatter));
		return { data: isMapping(value) ? value : {}, frontmatter, body, error: null };
	} catch (e) {
		return { data: {}, frontmatter, body, error: e instanceof Error ? e.message : String(e) };
	}
}

/**
 * The note's frontmatter tags (`tags`, and Obsidian's older `tag`), without a
 * leading "#". Obsidian accepts `tags: ["#Food"]` and `tags: "#Food, Meat"`,
 * and the plugin once failed to match the recipe type on the hash-prefixed
 * form (CLAUDE.md trap), so the "#" is removed here, once, for every caller.
 * A string value is split on commas and whitespace, as Obsidian does.
 * Order is kept and duplicates are dropped; case is kept.
 */
export function frontmatterTags(data: Record<string, unknown>): string[] {
	const seen = new Set<string>();
	const tags: string[] = [];
	for (const key of ["tags", "tag"]) {
		const value = data[key];
		const items: unknown[] = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[,\s]+/) : [];
		for (const item of items) {
			if (typeof item !== "string" && typeof item !== "number") continue;
			const tag = String(item).trim().replace(/^#+/, "");
			if (tag && !seen.has(tag)) {
				seen.add(tag);
				tags.push(tag);
			}
		}
	}
	return tags;
}
