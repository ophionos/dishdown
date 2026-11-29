/**
 * Dishdown (#44): a minimal XLSX sheet reader for the converter. The caller
 * unzips the file and passes the text of `xl/sharedStrings.xml` and of a sheet.
 * Only cell values are read: shared strings, inline strings, formula results,
 * booleans and numbers (as written, e.g. "17.399999999999999"). Styles, dates
 * and formulas are not interpreted.
 */

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** XML entities, then the OOXML `_xHHHH_` escapes. */
function decode(text: string): string {
	return text
		.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e: string) =>
			e.startsWith("#x") ? String.fromCodePoint(parseInt(e.slice(2), 16)) : e.startsWith("#") ? String.fromCodePoint(Number(e.slice(1))) : ENTITIES[e]!,
		)
		.replace(/_x([0-9a-fA-F]{4})_/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
}

/** The text of every `<t>` in a fragment (rich-text runs joined). */
function textOf(xml: string): string {
	let out = "";
	// The lookbehind skips an empty <t/>, which has no closing tag.
	for (const m of xml.matchAll(/<t(?:\s[^>]*)?(?<!\/)>([\s\S]*?)<\/t>/g)) out += m[1]!;
	return decode(out);
}

export function readSharedStrings(xml: string): string[] {
	const out: string[] = [];
	for (const m of xml.matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)) {
		// Phonetic runs (<rPh>) are reading aids, not part of the text.
		out.push(textOf((m[1] ?? "").replace(/<rPh\b[\s\S]*?<\/rPh>/g, "")));
	}
	return out;
}

/** "A" → 0, "Z" → 25, "AA" → 26. */
function columnIndex(letters: string): number {
	let n = 0;
	for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
	return n - 1;
}

function attr(attrs: string, name: string): string | null {
	return new RegExp(`\\s${name}="([^"]*)"`).exec(attrs)?.[1] ?? null;
}

/**
 * The rows of a sheet as arrays of cell strings. Row i is the sheet's row
 * i + 1; a missing row is []; a missing cell before the last one is "".
 */
export function readSheetRows(xml: string, sharedStrings: readonly string[]): string[][] {
	const data = /<sheetData\b[^>]*>([\s\S]*?)<\/sheetData>/.exec(xml)?.[1] ?? "";
	const rows: string[][] = [];
	for (const rowMatch of data.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
		const r = attr(rowMatch[1]!, "r");
		const rowIndex = r === null ? rows.length : Number(r) - 1;
		while (rows.length < rowIndex) rows.push([]);
		const cells: string[] = [];
		for (const c of (rowMatch[2] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
			const attrs = c[1]!;
			const ref = attr(attrs, "r");
			const col = ref === null ? cells.length : columnIndex(/^[A-Z]+/.exec(ref)?.[0] ?? "A");
			while (cells.length < col) cells.push("");
			cells[col] = cellValue(attr(attrs, "t"), c[2] ?? "", sharedStrings);
		}
		rows[rowIndex] = cells;
	}
	return rows;
}

function cellValue(type: string | null, inner: string, sharedStrings: readonly string[]): string {
	if (type === "inlineStr") return textOf(/<is>([\s\S]*?)<\/is>/.exec(inner)?.[1] ?? "");
	const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
	if (v === undefined) return "";
	if (type === "s") return sharedStrings[Number(v)] ?? "";
	return decode(v);
}
