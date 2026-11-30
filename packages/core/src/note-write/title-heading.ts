/**
 * The rename's companion write (#93). The recipe page takes its title from the
 * file name and hides the note's `# Title` heading when it matches that title
 * (`stripRedundantBodyContent`). After a rename the old heading no longer
 * matches and shows as body text, so the rename rewrites it.
 *
 * The heading is found by the page's own rule (the first heading whose text is
 * the title, ignoring case; only a level-1 heading counts), so exactly the
 * heading the page hid before is rewritten. The write is fence-aware: a heading
 * inside a code block is never touched. Only the heading text changes; the
 * `#` run, the spacing, closing hashes and the line ending stay as they were.
 */
import { markFencedLines } from "../parser/code-fence";
import { splitFrontmatter } from "../parser/recipe-frontmatter-strip";
import { findHeadingIndex } from "../parser/recipe-heading-search";

const TITLE_LINE_RE = /^(#[ \t]+)(.+?)([ \t]+#+)?(\r?)$/;

/** The note with its title heading renamed from `oldTitle` to `newTitle`, or `text` unchanged. */
export function renameTitleHeading(text: string, oldTitle: string, newTitle: string): string {
	const { frontmatter, body } = splitFrontmatter(text);
	const lines = body.split("\n");
	// Fence-blind first, as the page reads it; then refuse a fenced line.
	const { index, level } = findHeadingIndex(lines, oldTitle);
	if (index < 0 || level !== 1) return text;
	if (markFencedLines(lines)[index]) return text;
	const m = TITLE_LINE_RE.exec(lines[index]!);
	if (!m) return text;
	lines[index] = `${m[1]}${newTitle}${m[3] ?? ""}${m[4]}`;
	return frontmatter + lines.join("\n");
}
