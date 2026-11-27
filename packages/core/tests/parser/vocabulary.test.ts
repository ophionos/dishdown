// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
import { describe, it, expect } from "vitest";
import {
	compileUnitTable,
	compileQualifierTable,
	compileVocabulary,
} from "../../src/parser/vocabulary";

describe("compileUnitTable", () => {
	it("falls back to the English vocabulary for an unknown locale", () => {
		const units = compileUnitTable("kl-KL", "");
		expect(units.forms.get("tbsp")).toBe("tbsp");
		expect(units.forms.get("cups")).toBe("cup");
	});

	it("adds locale forms on top of English", () => {
		const units = compileUnitTable("pt-PT", "");
		expect(units.forms.get("colher de sopa")).toBe("c. sopa");
		expect(units.forms.get("gr")).toBe("g");
		// shared metric units still resolve through the English base
		expect(units.forms.get("kg")).toBe("kg");
	});

	it("lets a locale suppress a conflicting English form", () => {
		expect(compileUnitTable("en", "").forms.get("c")).toBe("cup");
		expect(compileUnitTable("pt-PT", "").forms.has("c")).toBe(false);
	});

	it("gives user aliases precedence over both locale and English", () => {
		const units = compileUnitTable("pt-PT", "colher de sopa -> tbsp\ncups -> mug");
		expect(units.forms.get("colher de sopa")).toBe("tbsp");
		expect(units.forms.get("cups")).toBe("mug");
	});

	it("reports the longest form in words so the matcher knows its lookahead", () => {
		expect(compileUnitTable("pt-PT", "").maxWords).toBeGreaterThanOrEqual(3);
		expect(compileUnitTable("pt-PT", "a b c d -> x").maxWords).toBe(4);
	});
});

describe("compileQualifierTable", () => {
	it("carries the English list for the base locale, without chopped", () => {
		const en = compileQualifierTable("en");
		expect(en.forms.get("to taste")).toBe("to taste");
		expect(en.forms.has("chopped")).toBe(false);
	});

	it("carries the locale's size and preparation words", () => {
		const qualifiers = compileQualifierTable("pt-PT").forms;
		expect(qualifiers.has("picada")).toBe(true);
		expect(qualifiers.has("media")).toBe(true);
		expect(qualifiers.has("qb")).toBe(true);
	});

	// grosso/fino read as size words and are not: sal grosso and sal fino are two
	// separate products, so lifting either would merge them in the grocery list.
	it("does not treat coarse/fine as size words", () => {
		const qualifiers = compileQualifierTable("pt-PT").forms;
		for (const grade of ["grosso", "grossa", "fino", "fina"]) {
			expect(qualifiers.has(grade)).toBe(false);
		}
	});

	it("does not treat variety words as qualifiers", () => {
		const qualifiers = compileQualifierTable("pt-PT").forms;
		for (const variety of ["roxa", "preta", "branco", "integral", "doce", "frances"]) {
			expect(qualifiers.has(variety)).toBe(false);
		}
	});
});

describe("compileVocabulary", () => {
	it("bundles the unit and qualifier tables", () => {
		const vocabulary = compileVocabulary("pt-PT", "");
		expect(vocabulary.units.forms.size).toBeGreaterThan(0);
		expect(vocabulary.qualifiers.forms.size).toBeGreaterThan(0);
	});
});

// Dishdown: CRLF case (CLAUDE.md trap). Unit mappings saved with CRLF endings
// must compile to the same table as the LF text.
describe("compileUnitTable with CRLF unit mappings", () => {
	it("gives the same user aliases as the LF text", () => {
		const units = compileUnitTable("pt-PT", "colher de sopa -> tbsp\r\ncups -> mug\r\n");
		expect(units.forms.get("colher de sopa")).toBe("tbsp");
		expect(units.forms.get("cups")).toBe("mug");
	});
});

// Dishdown: CLAUDE.md trap "Silent English". The plugin compiled English-only
// tables for an unknown id; now the vocabulary refuses it.
describe("compileVocabulary with an unknown locale id", () => {
	it("throws for an unknown or wrongly cased id, and accepts the base and registered ids", () => {
		expect(() => compileVocabulary("pt-pt", "")).toThrow(/Unknown recipe locale "pt-pt"/);
		expect(() => compileVocabulary("", "")).toThrow(/Unknown recipe locale/);
		expect(() => compileVocabulary("en", "")).not.toThrow();
		expect(() => compileVocabulary("pt-PT", "")).not.toThrow();
	});
});
