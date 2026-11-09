// Dishdown tests for the pt-PT words, decimals and findDurations. The phrases
// come from a survey of the duration phrases in the real pt-PT corpus.
import { describe, it, expect } from "vitest";
import { DURATION_RE, findDurations, matchToSeconds } from "../../src/timer/duration-detect";
import { parseDurationInput } from "../../src/timer/parse-duration-input";

function first(text: string, pref: "min" | "max" = "max"): number | null {
	const m = new RegExp(DURATION_RE.source, DURATION_RE.flags).exec(text);
	return m ? matchToSeconds(m, pref) : null;
}

describe("DURATION_RE in pt-PT", () => {
	it.each([
		["Deixe cozer 10 minutos.", 600],
		["Cozinhe durante 1 minuto", 60],
		["Leve ao micro-ondas 30 segundos", 30],
		["Asse 20 min. no forno", 1200],
		["Coza 2 horas em lume brando", 7200],
		["Cozinhe 1 hora e 30 minutos", 5400],
		["Coza 1 hora 15 minutos", 4500],
		["Deixe repousar 1,5 horas", 5400],
		["Bata 45 seg", 45],
	])("reads %j as %i seconds", (text, seconds) => {
		expect(first(text)).toBe(seconds);
	});

	it.each([
		["Cozinhe 15 a 20 minutos", 900, 1200],
		["Cozinhe 15-20 minutos", 900, 1200],
		["Salteie 2–3 minutos", 120, 180],
		["Frite 5 a 6 min. de cada lado", 300, 360],
		["Asse 45 a 50 minutos", 2700, 3000],
		["Coza 2 a 3 horas", 7200, 10800],
	])("reads the range %j as %i..%i seconds", (text, lo, hi) => {
		expect(first(text, "min")).toBe(lo);
		expect(first(text, "max")).toBe(hi);
	});

	it.each([
		"Pré-aqueça o forno a 180 graus",
		"Junte 2 a 3 colheres de azeite",
		"Corte em 4 pedaços",
		"Almoço entre 13h30 e 15h",
		"Deixe repousar pelo menos uma hora",
	])("finds no duration in %j", (text) => {
		expect(first(text)).toBeNull();
	});

	it("still reads the English 'and' between hours and minutes", () => {
		expect(first("Roast for 1 hour and 15 minutes")).toBe(4500);
	});

	it("converts a decimal hour before rounding (the plugin gave 2 hours)", () => {
		expect(first("Simmer for 1.5 hours")).toBe(5400);
	});
});

describe("findDurations", () => {
	it("returns every phrase with offsets and both bounds", () => {
		const text = "Coza 10 minutos, junte o arroz e coza mais 15 a 18 minutos.";
		const found = findDurations(text);
		expect(found).toHaveLength(2);
		expect(found[0]).toEqual({ index: 5, end: 15, text: "10 minutos", minSeconds: 600, maxSeconds: 600 });
		expect(found[1]!.text).toBe("15 a 18 minutos");
		expect(found[1]!.minSeconds).toBe(900);
		expect(found[1]!.maxSeconds).toBe(1080);
		expect(text.slice(found[1]!.index, found[1]!.end)).toBe("15 a 18 minutos");
	});

	it("skips a zero duration", () => {
		expect(findDurations("0 minutos")).toEqual([]);
	});

	it("does not share regex state between calls", () => {
		const text = "Bake for 25-30 minutes";
		expect(findDurations(text)).toHaveLength(1);
		expect(findDurations(text)).toHaveLength(1);
		DURATION_RE.lastIndex = 5;
		expect(findDurations(text)).toHaveLength(1);
	});

	it("works the same on a CRLF text", () => {
		const lf = "Coza 10 minutos.\nAsse 25-30 minutos.\n";
		const crlf = lf.replace(/\n/g, "\r\n");
		const strip = (t: string) => findDurations(t).map((d) => ({ text: d.text, min: d.minSeconds, max: d.maxSeconds }));
		expect(strip(crlf)).toEqual(strip(lf));
		expect(strip(crlf)).toHaveLength(2);
	});
});

describe("parseDurationInput", () => {
	it("prefers the strict mm:ss form", () => {
		expect(parseDurationInput("2:30", "max")).toBe(150);
	});

	it("treats a bare number as minutes", () => {
		expect(parseDurationInput("5", "max")).toBe(300);
	});

	it("falls back to a spoken phrase in English or pt-PT", () => {
		expect(parseDurationInput("1 hour 30 min", "max")).toBe(5400);
		expect(parseDurationInput("1 hora e 30 minutos", "max")).toBe(5400);
		expect(parseDurationInput("10 a 15 minutos", "min")).toBe(600);
	});

	it("returns null for text with no duration", () => {
		expect(parseDurationInput("sal q.b.", "max")).toBeNull();
		expect(parseDurationInput("", "max")).toBeNull();
	});
});
