// Dishdown (#127): links to a renamed note in other notes.
import { describe, expect, it } from "vitest";
import { findNoteLinks, planRenameLinks, resolveLinkpath } from "../../src/note-write/rename-links";

const NOTES = [
	"recipes/Molho holandês.md",
	"recipes/Bacalhau à Brás.md",
	"recipes/Sobremesas/Arroz doce.md",
	"recipes/Arroz doce.md",
	"recipes/Sobremesas/Leite creme.md",
	"pantry.md",
];

describe("resolveLinkpath", () => {
	it("resolves a bare name by its unique file name, without case and with or without .md", () => {
		for (const lp of ["Molho holandês", "molho HOLANDÊS", "Molho holandês.md", "recipes/Molho holandês", "/recipes/Molho holandês"]) {
			expect(resolveLinkpath(lp, "pantry.md", NOTES), lp).toEqual({ kind: "note", path: "recipes/Molho holandês.md" });
		}
	});

	it("resolves a path link by the end of the path, and a relative one from the note's folder", () => {
		expect(resolveLinkpath("Sobremesas/Arroz doce", "pantry.md", NOTES)).toEqual({ kind: "note", path: "recipes/Sobremesas/Arroz doce.md" });
		expect(resolveLinkpath("./Leite creme", "recipes/Sobremesas/Arroz doce.md", NOTES)).toEqual({ kind: "note", path: "recipes/Sobremesas/Leite creme.md" });
		expect(resolveLinkpath("../Arroz doce", "recipes/Sobremesas/Leite creme.md", NOTES)).toEqual({ kind: "note", path: "recipes/Arroz doce.md" });
		expect(resolveLinkpath("../../../x", "recipes/a.md", NOTES)).toEqual({ kind: "none" });
	});

	it("calls a name of two notes ambiguous, and a part of a name no match", () => {
		expect(resolveLinkpath("Arroz doce", "pantry.md", NOTES)).toEqual({ kind: "ambiguous", paths: ["recipes/Sobremesas/Arroz doce.md", "recipes/Arroz doce.md"] });
		expect(resolveLinkpath("doce", "pantry.md", NOTES)).toEqual({ kind: "none" });
		expect(resolveLinkpath("emesas/Arroz doce", "pantry.md", NOTES)).toEqual({ kind: "none" });
		expect(resolveLinkpath("", "pantry.md", NOTES)).toEqual({ kind: "none" });
	});
});

describe("findNoteLinks", () => {
	it("finds wikilinks, embeds and Markdown links to notes, not in code", () => {
		const text = [
			"- [[A]] e ![[B|b]] e [[C#Passo 2|c]]",
			"[texto](D.md) [web](https://x.pt/E.md) [img](f.png) [<g>](<G H.md#x>)",
			"`[[Not]]` and ``[x](Not.md)``",
			"```",
			"[[Fenced]]",
			"```",
			"| [[T\\|alias]] |",
		].join("\n");
		expect(findNoteLinks(text).map((l) => [l.line, l.kind, l.linkpath])).toEqual([
			[0, "wiki", "A"],
			[0, "wiki", "B"],
			[0, "wiki", "C"],
			[1, "markdown", "D.md"],
			[1, "markdown", "G H.md"],
			[6, "wiki", "T"],
		]);
	});

	it("decodes a Markdown target and gives the offsets of the written target", () => {
		const line = "Ver [o molho](Molho%20holand%C3%AAs.md#Notas \"t\").";
		const [link] = findNoteLinks(line);
		expect(link).toMatchObject({ linkpath: "Molho holandês.md", raw: "Molho%20holand%C3%AAs.md" });
		expect(line.slice(link!.start, link!.end)).toBe("Molho%20holand%C3%AAs.md");
	});
});

describe("planRenameLinks", () => {
	const FROM = "recipes/Molho holandês.md";
	const TO = "recipes/Molho bearnês.md";

	it("rewrites every form of link, keeps alias, heading and encoding, and changes only those lines", () => {
		const text = [
			"# Bacalhau",
			"",
			"- *½* [[Molho holandês]]",
			"- [[molho holandês|o molho]] e ![[Molho holandês#Passo 2]]",
			"- [[recipes/Molho holandês.md]]",
			"- [molho](Molho%20holand%C3%AAs.md#Notas) e [m](<Molho holandês.md>)",
			"- [[Bacalhau à Brás]] fica",
			"```",
			"[[Molho holandês]]",
			"```",
			"",
		].join("\n");
		const plan = planRenameLinks([{ path: "recipes/Bacalhau à Brás.md", text }, { path: FROM, text: "# Molho holandês\n" }], FROM, TO);
		expect(plan.unresolved).toEqual([]);
		expect(plan.notes).toHaveLength(1);
		const note = plan.notes[0]!;
		expect(note.changes.map((c) => c.line)).toEqual([2, 3, 4, 5]);
		expect(note.after.split("\n").slice(2, 6)).toEqual([
			"- *½* [[Molho bearnês]]",
			"- [[Molho bearnês|o molho]] e ![[Molho bearnês#Passo 2]]",
			"- [[recipes/Molho bearnês.md]]",
			"- [molho](Molho%20bearn%C3%AAs.md#Notas) e [m](<Molho bearnês.md>)",
		]);
		// Everything else keeps its bytes, the fenced block too.
		expect(note.after.split("\n").filter((_, i) => i < 2 || i > 5)).toEqual(text.split("\n").filter((_, i) => i < 2 || i > 5));
	});

	it("keeps CRLF and a last line without a line break", () => {
		const text = "# X\r\n\r\n- [[Molho holandês]]\r\n- Sal\r\n[[Molho holandês]]";
		const plan = planRenameLinks([{ path: "recipes/X.md", text }, { path: FROM, text: "" }], FROM, TO);
		expect(plan.notes[0]!.after).toBe("# X\r\n\r\n- [[Molho bearnês]]\r\n- Sal\r\n[[Molho bearnês]]");
	});

	it("rewrites the renamed note's links to itself, and pantry.md", () => {
		const plan = planRenameLinks(
			[
				{ path: FROM, text: "Ver [[#Notas]] e [[Molho holandês#Notas]]\n" },
				{ path: "pantry.md", text: "- [[Molho holandês]]\n" },
			],
			FROM,
			TO
		);
		expect(plan.notes.map((n) => [n.path, n.after])).toEqual([
			[FROM, "Ver [[#Notas]] e [[Molho bearnês#Notas]]\n"],
			["pantry.md", "- [[Molho bearnês]]\n"],
		]);
	});

	it("leaves an ambiguous link and lists it; a path link that names the note is rewritten", () => {
		const notes = [
			{ path: "recipes/Arroz doce.md", text: "" },
			{ path: "recipes/Sobremesas/Arroz doce.md", text: "" },
			{ path: "recipes/Menu.md", text: "- [[Arroz doce]]\n- [[Sobremesas/Arroz doce|o doce]]\n" },
		];
		const plan = planRenameLinks(notes, "recipes/Sobremesas/Arroz doce.md", "recipes/Sobremesas/Arroz de leite.md");
		expect(plan.notes[0]!.after).toBe("- [[Arroz doce]]\n- [[Sobremesas/Arroz de leite|o doce]]\n");
		expect(plan.unresolved).toEqual([
			{ path: "recipes/Menu.md", line: 0, text: "- [[Arroz doce]]", candidates: ["recipes/Arroz doce.md", "recipes/Sobremesas/Arroz doce.md"] },
		]);
	});

	it("adds the folder when the new name alone would name two notes", () => {
		const notes = [
			{ path: "recipes/Sopa.md", text: "" },
			{ path: "recipes/Inverno/Caldo.md", text: "" },
			{ path: "recipes/Menu.md", text: "- [[Caldo]]\n" },
		];
		const plan = planRenameLinks(notes, "recipes/Inverno/Caldo.md", "recipes/Inverno/Sopa.md");
		expect(plan.notes[0]!.after).toBe("- [[Inverno/Sopa]]\n");
	});

	it("rewrites a relative Markdown link and encodes a new name that needs it", () => {
		const notes = [
			{ path: "recipes/Sobremesas/Leite creme.md", text: "" },
			{ path: "recipes/Sobremesas/Menu.md", text: "[l](./Leite%20creme.md) [p](../Sobremesas/Leite%20creme.md)\n" },
			{ path: "recipes/Menu2.md", text: "[l](Leite_creme.md)\n" },
		];
		const plan = planRenameLinks(notes, "recipes/Sobremesas/Leite creme.md", "recipes/Sobremesas/Leite (creme) queimado.md");
		expect(plan.notes[0]!.after).toBe("[l](./Leite%20%28creme%29%20queimado.md) [p](../Sobremesas/Leite%20%28creme%29%20queimado.md)\n");
		// A link that names another note is not touched.
		expect(plan.notes).toHaveLength(1);
	});

	it("changes nothing when no note links to the renamed note", () => {
		expect(planRenameLinks([{ path: "recipes/A.md", text: "[[B]]\n" }, { path: FROM, text: "" }], FROM, TO)).toEqual({ notes: [], unresolved: [] });
	});
});
