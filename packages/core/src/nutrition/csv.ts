/**
 * Dishdown (#44): a small RFC 4180 CSV reader for the USDA files. Quoted
 * fields may hold commas, doubled quotes and line breaks. Blank lines are
 * skipped; a leading BOM is removed.
 */
export function parseCsv(text: string): string[][] {
	const rows: string[][] = [];
	let row: string[] = [];
	let field = "";
	let quoted = false;
	// A row with one empty unquoted field is a blank line.
	let fieldWasQuoted = false;
	const endField = () => {
		row.push(field);
		field = "";
	};
	const endRow = () => {
		endField();
		if (!(row.length === 1 && row[0] === "" && !fieldWasQuoted)) rows.push(row);
		row = [];
		fieldWasQuoted = false;
	};
	const start = text.charCodeAt(0) === 0xfeff ? 1 : 0;
	for (let i = start; i < text.length; i++) {
		const ch = text[i]!;
		if (quoted) {
			if (ch === '"') {
				if (text[i + 1] === '"') {
					field += '"';
					i++;
				} else quoted = false;
			} else field += ch;
		} else if (ch === '"') {
			quoted = true;
			fieldWasQuoted = true;
		} else if (ch === ",") {
			endField();
			fieldWasQuoted = false;
		} else if (ch === "\n") {
			endRow();
		} else if (ch === "\r") {
			if (text[i + 1] === "\n") i++;
			endRow();
		} else field += ch;
	}
	if (field !== "" || row.length > 0 || fieldWasQuoted) endRow();
	return rows;
}
