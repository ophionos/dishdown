import { describe, expect, it } from "vitest";
import { minutesFromText, toMinutes } from "../../src/parser/duration-minutes";

describe("minutesFromText", () => {
	it.each([
		["45", 45],
		["45 min", 45],
		["1h30", 90],
		["1 h 30", 90],
		["1h30m", 90],
		["1 hora e 30 minutos", 90],
		["1:30", 90],
		["0:45", 45],
		["12:05", 725],
		["PT1H30M", 90],
		["pt45m", 45],
		["1.5h", 90],
		["1,5 h", 90],
		["0,25h", 15],
		["PT20S", 1],
	])("reads %j as %i minutes", (text, minutes) => {
		expect(minutesFromText(text)).toBe(minutes);
	});

	it.each(["", "  ", "0", "0:00", "PT0M", "0h"])("reads %j as no time", (text) => {
		expect(minutesFromText(text)).toBeNull();
	});

	it.each(["soon", "1:75", "PT", "abc 1:30"])("refuses %j", (text) => {
		expect(minutesFromText(text)).toBeUndefined();
	});
});

describe("toMinutes", () => {
	it("keeps numbers, and reads text that holds no duration as its first number", () => {
		expect(toMinutes(50)).toBe(50);
		expect(toMinutes("50")).toBe(50);
		expect(toMinutes("cerca de 40")).toBe(40);
		expect(toMinutes("soon")).toBeNull();
		expect(toMinutes(null)).toBeNull();
		expect(toMinutes(Number.NaN)).toBeNull();
	});
});
