// Dishdown (#44): the minimal XLSX and CSV readers the converter uses.
import { describe, it, expect } from "vitest";
import { readSharedStrings, readSheetRows } from "../../src/nutrition/xlsx";
import { parseCsv } from "../../src/nutrition/csv";

const SHARED = [
	'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n',
	'<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="5" uniqueCount="5">',
	"<si><t>Cod</t></si>",
	'<si><t xml:space="preserve">Energia\r\n[kcal] </t></si>',
	"<si><t>Fish &amp; chips &lt;1&gt; &quot;x&quot; &apos;y&apos; &#233;&#x00E9;</t></si>",
	"<si><r><rPr><b/></rPr><t>Rich</t></r><r><t xml:space=\"preserve\"> text</t></r><rPh sb=\"0\" eb=\"1\"><t>PHONETIC</t></rPh></si>",
	"<si><t>Line_x000D_break</t></si>",
	"<si><t/></si>",
	"</sst>",
].join("");

const SHEET = [
	'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n',
	'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:D4"/>',
	'<cols><col min="1" max="3" width="10"/></cols><sheetData>',
	'<row r="1" spans="1:4"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>',
	'<row r="2"><c r="A2" s="2"><v>17.399999999999999</v></c><c r="C2" t="inlineStr"><is><t>inline &amp; more</t></is></c><c r="D2" s="1"/></row>',
	'<row r="4"><c r="B4" t="s"><v>2</v></c><c r="AA4" t="str"><f>A2</f><v>formula</v></c><c r="AB4" t="b"><v>1</v></c></row>',
	'<row r="5"><c r="A5" t="s"><v>3</v></c><c r="B5" t="s"><v>4</v></c><c r="C5" t="s"><v>5</v></c></row>',
	'<row r="6" spans="1:4"/>',
	"</sheetData></worksheet>",
].join("");

describe("readSharedStrings", () => {
	it("reads plain, preserved, rich text without phonetic runs, entities and _x escapes", () => {
		expect(readSharedStrings(SHARED)).toEqual(["Cod", "Energia\r\n[kcal] ", "Fish & chips <1> \"x\" 'y' éé", "Rich text", "Line\rbreak", ""]);
	});
});

describe("readSheetRows", () => {
	it("gives each row as cell strings, with missing cells and rows as empty", () => {
		const rows = readSheetRows(SHEET, readSharedStrings(SHARED));
		expect(rows[0]).toEqual(["Cod", "Energia\r\n[kcal] "]);
		expect(rows[1]).toEqual(["17.399999999999999", "", "inline & more", ""]);
		expect(rows[2]).toEqual([]);
		const row4 = rows[3]!;
		expect(row4.length).toBe(28);
		expect(row4[0]).toBe("");
		expect(row4[1]).toBe("Fish & chips <1> \"x\" 'y' éé");
		expect(row4[26]).toBe("formula");
		expect(row4[27]).toBe("1");
		expect(rows[4]).toEqual(["Rich text", "Line\rbreak", ""]);
		expect(rows[5]).toEqual([]);
		expect(rows.length).toBe(6);
	});

	it("reads cells without an r attribute in order", () => {
		const xml = "<worksheet><sheetData><row><c t=\"inlineStr\"><is><t>a</t></is></c><c><v>2</v></c></row></sheetData></worksheet>";
		expect(readSheetRows(xml, [])).toEqual([["a", "2"]]);
	});
});

describe("parseCsv", () => {
	it("reads quoted fields with commas, doubled quotes and line breaks", () => {
		const text = '"fdc_id","description","amount"\n"1","Rice, white, ""long""","7.13"\n2,"two\nlines",\n';
		expect(parseCsv(text)).toEqual([
			["fdc_id", "description", "amount"],
			["1", 'Rice, white, "long"', "7.13"],
			["2", "two\nlines", ""],
		]);
	});

	it("reads CRLF line ends, a BOM and a last line without a break", () => {
		const text = '﻿"a","b"\r\n"1","x, y"\r\n3,4';
		expect(parseCsv(text)).toEqual([
			["a", "b"],
			["1", "x, y"],
			["3", "4"],
		]);
	});

	it("keeps a CRLF inside quotes and skips blank lines", () => {
		expect(parseCsv('"a\r\nb",c\r\n\r\nd,e\r\n')).toEqual([
			["a\r\nb", "c"],
			["d", "e"],
		]);
	});
});
