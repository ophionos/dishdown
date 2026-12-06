// Dishdown (#127): find the links to a renamed note in other notes and rewrite them.
//
// The rules are in docs/architecture.md "Writes to notes" ("A rename can update links").
// In short:
// - Links: wikilinks `[[Name]]`, `[[Name|alias]]`, `[[Name#heading]]`, `[[Folder/Name]]`,
//   embeds `![[...]]`, and Markdown links `[text](Name.md)` with a URL-encoded or `<...>`
//   target. Not inside a fenced code block or an inline code span.
// - Resolution: a link path names the note whose path, without `.md`, is the link path
//   or ends in `/` + the link path, compared without case. A link path starting with
//   `./` or `../` is relative to the note that holds the link. Exactly one such note:
//   resolved. Several: ambiguous. The link is then left as it is and listed, because
//   which of them Obsidian opens is not documented.
// - A rewrite changes only the file name in the link (a rename never changes the
//   folder), keeps the alias, the heading, `.md` and the encoding style, and changes only
//   the lines that hold such a link. When the new name alone would match several notes,
//   folders are added from the note's path until the link path matches one note.
import { markFencedLines } from "../parser/code-fence";

/** A note of the data folder: its path relative to the data folder (`recipes/Sopa.md`) and its text. */
export interface LinkNote {
	path: string;
	text: string;
}

export interface NoteLink {
	/** 0-based line index. */
	line: number;
	/** Start and end of the link target text within the line (what a rewrite replaces). */
	start: number;
	end: number;
	kind: "wiki" | "markdown";
	/** The link path as written in the target (still encoded in a Markdown link), without the subpath and alias. */
	raw: string;
	/** The decoded link path, without `#heading`, `|alias` and `<>`. */
	linkpath: string;
	/** True for a Markdown link written as `<target>`. */
	angle: boolean;
}

export type LinkResolution = { kind: "note"; path: string } | { kind: "ambiguous"; paths: string[] } | { kind: "none" };

export interface LinkChange {
	line: number;
	before: string;
	after: string;
}

export interface UnresolvedLink {
	/** The note that holds the link. */
	path: string;
	line: number;
	/** The whole line, as written. */
	text: string;
	/** The notes the link could name. */
	candidates: string[];
}

export interface NoteLinkPlan {
	path: string;
	/** The note's text as scanned; a write checks the file is still this text. */
	before: string;
	after: string;
	changes: LinkChange[];
}

export interface RenameLinkPlan {
	notes: NoteLinkPlan[];
	unresolved: UnresolvedLink[];
}

function splitKeepingBreaks(text: string): string[] {
	return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

function withoutBreak(line: string): string {
	return line.replace(/\r?\n$/, "");
}

function stripMd(path: string): string {
	return path.replace(/\.md$/i, "");
}

function fold(path: string): string {
	return path.normalize("NFC").toLowerCase();
}

function folderOf(path: string): string {
	const i = path.lastIndexOf("/");
	return i === -1 ? "" : path.slice(0, i);
}

/** Ranges of inline code spans in one line (a run of backticks up to the same run). */
function codeSpans(line: string): [number, number][] {
	const spans: [number, number][] = [];
	const re = /`+/g;
	let m: RegExpExecArray | null;
	while ((m = re.exec(line)) !== null) {
		const ticks = m[0];
		const close = line.indexOf(ticks, m.index + ticks.length);
		if (close === -1) continue;
		spans.push([m.index, close + ticks.length]);
		re.lastIndex = close + ticks.length;
	}
	return spans;
}

const WIKI = /(!?)\[\[([^\]|#^\n]*)((?:[#^][^\]|\n]*)?)((?:\|[^\]\n]*)?)\]\]/g;
// `[text](target)` or `[text](target "title")`; the target is `<...>` or has no spaces.
const MARKDOWN = /(!?)\[(?:[^\]\n\\]|\\.)*\]\((<[^>\n]*>|[^\s()<>]+)((?:\s+"[^"\n]*")?)\)/g;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

function decode(text: string): string | null {
	try {
		return decodeURIComponent(text);
	} catch {
		return null;
	}
}

/** The links of a note, in order. Lines inside a fenced code block and inline code spans are skipped. */
export function findNoteLinks(text: string): NoteLink[] {
	const lines = splitKeepingBreaks(text).map(withoutBreak);
	const fenced = markFencedLines(lines);
	const out: NoteLink[] = [];
	lines.forEach((line, i) => {
		if (fenced[i] || (!line.includes("](") && !line.includes("[["))) return;
		const spans = codeSpans(line);
		const inCode = (at: number): boolean => spans.some(([a, b]) => at >= a && at < b);
		for (const m of line.matchAll(WIKI)) {
			if (inCode(m.index)) continue;
			// In a table, Obsidian writes the alias bar as `\|`: the backslash is not part of the name.
			const raw = m[2]!.endsWith("\\") && m[4] !== "" ? m[2]!.slice(0, -1) : m[2]!;
			if (raw.trim() === "") continue;
			const start = m.index + m[1]!.length + 2;
			out.push({ line: i, start, end: start + raw.length, kind: "wiki", raw, linkpath: raw.trim(), angle: false });
		}
		for (const m of line.matchAll(MARKDOWN)) {
			if (inCode(m.index)) continue;
			const target = m[2]!;
			const angle = target.startsWith("<");
			const inner = angle ? target.slice(1, -1) : target;
			const hash = inner.indexOf("#");
			const raw = hash === -1 ? inner : inner.slice(0, hash);
			if (raw === "" || SCHEME.test(raw) || !/\.md$/i.test(raw)) continue;
			const decoded = angle ? raw : decode(raw);
			if (decoded === null) continue;
			const start = m.index + m[0].length - m[3]!.length - 1 - target.length + (angle ? 1 : 0);
			out.push({ line: i, start, end: start + raw.length, kind: "markdown", raw, linkpath: decoded, angle });
		}
	});
	return out.sort((a, b) => a.line - b.line || a.start - b.start);
}

/** Resolves `.` and `..` segments; null when the path climbs above the root. */
function normalizeSegments(path: string): string | null {
	const out: string[] = [];
	for (const seg of path.split("/")) {
		if (seg === "" || seg === ".") continue;
		if (seg === "..") {
			if (out.length === 0) return null;
			out.pop();
		} else out.push(seg);
	}
	return out.join("/");
}

/**
 * The note a link path names, among `notes` (paths relative to the data folder).
 * See the rules at the top of this file.
 */
export function resolveLinkpath(linkpath: string, sourcePath: string, notes: readonly string[]): LinkResolution {
	let lp = stripMd(linkpath.trim().replace(/\\/g, "/"));
	if (lp === "") return { kind: "none" };
	if (lp.startsWith("./") || lp.startsWith("../")) {
		const resolved = normalizeSegments(`${folderOf(sourcePath)}/${lp}`);
		if (resolved === null) return { kind: "none" };
		const hit = notes.filter((p) => fold(stripMd(p)) === fold(resolved));
		return hit.length === 1 ? { kind: "note", path: hit[0]! } : hit.length > 1 ? { kind: "ambiguous", paths: hit } : { kind: "none" };
	}
	lp = lp.replace(/^\/+/, "");
	const key = fold(lp);
	const hits = notes.filter((p) => {
		const n = fold(stripMd(p));
		return n === key || n.endsWith(`/${key}`);
	});
	if (hits.length === 1) return { kind: "note", path: hits[0]! };
	return hits.length > 1 ? { kind: "ambiguous", paths: hits } : { kind: "none" };
}

/** The shortest link path (at least `minSegments` trailing segments of `path`, without `.md`) that names only `path` among `notes`. */
function uniqueLinkpath(path: string, notes: readonly string[], minSegments: number): string {
	const segs = stripMd(path).split("/");
	for (let n = Math.max(1, minSegments); n <= segs.length; n++) {
		const lp = segs.slice(-n).join("/");
		const r = resolveLinkpath(lp, path, notes);
		if (r.kind === "note") return lp;
	}
	return segs.join("/");
}

/** Encodes a link path for a Markdown link: as `encodeURI` does, plus `(`, `)` and `#`. */
function encodeTarget(path: string): string {
	return encodeURI(path).replace(/[()#]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/** The new target text of a link to `to` (the renamed note), in the link's own form. */
function rewrittenTarget(link: NoteLink, sourcePath: string, to: string, notesAfter: readonly string[]): string {
	const hadMd = /\.md$/i.test(link.linkpath.trim());
	const written = stripMd(link.linkpath.trim());
	let lp: string;
	if (written.startsWith("./") || written.startsWith("../")) {
		// Relative: the same folder part, the new file name.
		lp = `${written.slice(0, written.lastIndexOf("/") + 1)}${stripMd(to).split("/").at(-1)!}`;
	} else {
		const segments = written.replace(/^\/+/, "").split("/").length;
		lp = (written.startsWith("/") ? "/" : "") + uniqueLinkpath(to, notesAfter, segments);
	}
	const withExt = hadMd || link.kind === "markdown" ? `${lp}.md` : lp;
	if (link.kind === "wiki") return withExt;
	if (link.angle) return withExt;
	// Keep the encoding style: a target written with `%` escapes, or one that needs them, is encoded.
	return link.raw.includes("%") || /[\s()<>#%]/.test(withExt) ? encodeTarget(withExt) : withExt;
}

/**
 * The link changes of a rename from `from` to `to` (paths relative to the data
 * folder, same folder). `notes` are the Markdown notes as they are before the
 * rename (the renamed note among them). A note's links that name `from` are
 * rewritten; ambiguous links that could name it are listed in `unresolved`.
 * Line endings and every other line keep their bytes.
 */
export function planRenameLinks(notes: readonly LinkNote[], from: string, to: string): RenameLinkPlan {
	const before = notes.map((n) => n.path);
	const after = before.map((p) => (p === from ? to : p));
	const plan: RenameLinkPlan = { notes: [], unresolved: [] };
	for (const note of notes) {
		const links = findNoteLinks(note.text);
		if (links.length === 0) continue;
		const parts = splitKeepingBreaks(note.text);
		const changes: LinkChange[] = [];
		const byLine = new Map<number, NoteLink[]>();
		for (const link of links) {
			const r = resolveLinkpath(link.linkpath, note.path, before);
			if (r.kind === "ambiguous" && r.paths.includes(from)) {
				plan.unresolved.push({ path: note.path, line: link.line, text: withoutBreak(parts[link.line]!), candidates: r.paths });
			}
			if (r.kind !== "note" || r.path !== from) continue;
			const list = byLine.get(link.line) ?? [];
			list.push(link);
			byLine.set(link.line, list);
		}
		for (const [line, list] of byLine) {
			const part = parts[line]!;
			const text = withoutBreak(part);
			const eol = part.slice(text.length);
			let out = text;
			// Right to left, so the earlier offsets stay valid.
			for (const link of [...list].sort((a, b) => b.start - a.start)) {
				out = out.slice(0, link.start) + rewrittenTarget(link, note.path, to, after) + out.slice(link.end);
			}
			if (out !== text) {
				changes.push({ line, before: text, after: out });
				parts[line] = out + eol;
			}
		}
		if (changes.length > 0) {
			changes.sort((a, b) => a.line - b.line);
			plan.notes.push({ path: note.path, before: note.text, after: parts.join(""), changes });
		}
	}
	return plan;
}
