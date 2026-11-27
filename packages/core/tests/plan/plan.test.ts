// Dishdown tests for the meal plan's dates, time windows and the Redom factor.
import { describe, it, expect } from "vitest";
import {
	addDays,
	daysBetween,
	eachDay,
	fitTimeWindow,
	formatPlanDate,
	formatTimeWindow,
	isPlanDate,
	makeTimeWindow,
	mondayOf,
	parseClock,
	parseTimeWindow,
	redomFactor,
	todayPlanDate,
	toTimeInput,
	weekdayIndex,
	windowMinutes
} from "../../src/index.ts";

describe("plan dates", () => {
	it("accepts only real YYYY-MM-DD dates", () => {
		expect(isPlanDate("2026-11-09")).toBe(true);
		expect(isPlanDate("2028-02-29")).toBe(true);
		expect(isPlanDate("2026-02-29")).toBe(false);
		expect(isPlanDate("2026-11-9")).toBe(false);
		expect(isPlanDate("2026-11-09T00:00")).toBe(false);
		expect(isPlanDate("")).toBe(false);
	});

	it("accepts only the years 1900 to 2199", () => {
		expect(isPlanDate("1900-01-01")).toBe(true);
		expect(isPlanDate("2199-12-31")).toBe(true);
		expect(isPlanDate("1899-12-31")).toBe(false);
		expect(isPlanDate("0050-06-01")).toBe(false);
		expect(isPlanDate("2200-01-01")).toBe(false);
		expect(isPlanDate("9999-12-31")).toBe(false);
	});

	it("adds days across months, years and the DST change", () => {
		expect(addDays("2026-11-09", 1)).toBe("2026-11-10");
		expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
		expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
		// Europe/Lisbon moves the clocks on 2026-03-29 and 2026-10-25.
		expect(addDays("2026-03-28", 2)).toBe("2026-03-30");
		expect(addDays("2026-10-24", 2)).toBe("2026-10-26");
		expect(() => addDays("bad", 1)).toThrow(RangeError);
	});

	it("finds the Monday and the weekday (ISO order)", () => {
		expect(weekdayIndex("2026-11-09")).toBe(0); // Monday
		expect(weekdayIndex("2026-11-15")).toBe(6); // Sunday
		expect(mondayOf("2026-11-15")).toBe("2026-11-09");
		expect(mondayOf("2026-11-09")).toBe("2026-11-09");
		expect(mondayOf("2027-01-01")).toBe("2026-12-28");
	});

	it("lists and counts days", () => {
		expect(daysBetween("2026-11-09", "2026-11-15")).toBe(6);
		expect(eachDay("2026-11-30", "2026-12-02")).toEqual(["2026-11-30", "2026-12-01", "2026-12-02"]);
		expect(eachDay("2026-11-10", "2026-11-09")).toEqual([]);
	});

	it("gives today in a time zone, not in UTC", () => {
		const lateEvening = new Date("2026-11-09T23:30:00Z");
		expect(todayPlanDate(lateEvening, "UTC")).toBe("2026-11-09");
		expect(todayPlanDate(lateEvening, "Asia/Tokyo")).toBe("2026-11-10");
		expect(todayPlanDate(lateEvening, "America/New_York")).toBe("2026-11-09");
	});

	it("formats the weekday of the date itself in any time zone", () => {
		expect(formatPlanDate("2026-11-09", "en-GB")).toMatch(/Mon/);
		expect(formatPlanDate("2026-11-09", "pt-PT")).toMatch(/seg/);
	});
});

describe("time windows", () => {
	it("reads clocks", () => {
		expect(parseClock("13h30")).toBe(810);
		expect(parseClock("13:30")).toBe(810);
		expect(parseClock("15h")).toBe(900);
		expect(parseClock("9")).toBe(540);
		expect(parseClock("24h")).toBeNull();
		expect(parseClock("12h75")).toBeNull();
		expect(parseClock("noon")).toBeNull();
	});

	it("reads windows the way the household writes them", () => {
		expect(parseTimeWindow("13h30~15h")).toEqual({ kind: "home", start: 810, end: 900 });
		expect(parseTimeWindow("13:30 - 15:00")).toEqual({ kind: "home", start: 810, end: 900 });
		expect(parseTimeWindow("12h – 13h")).toEqual({ kind: "home", start: 720, end: 780 });
		expect(parseTimeWindow("12h às 13h")).toEqual({ kind: "home", start: 720, end: 780 });
		expect(parseTimeWindow("N/A")).toEqual({ kind: "away" });
		expect(parseTimeWindow("na")).toEqual({ kind: "away" });
		expect(parseTimeWindow("15h~13h")).toBeNull();
		expect(parseTimeWindow("13h30")).toBeNull();
		expect(parseTimeWindow("")).toBeNull();
	});

	it("formats windows and time inputs", () => {
		expect(formatTimeWindow({ kind: "home", start: 810, end: 900 })).toBe("13h30~15h");
		expect(formatTimeWindow({ kind: "home", start: 545, end: 600 })).toBe("9h05~10h");
		expect(formatTimeWindow({ kind: "away" })).toBe("N/A");
		expect(toTimeInput(545)).toBe("09:05");
	});

	it("validates a window built from two times", () => {
		expect(makeTimeWindow(810, 900)).toEqual({ kind: "home", start: 810, end: 900 });
		expect(makeTimeWindow(900, 900)).toBeNull();
		expect(makeTimeWindow(-1, 60)).toBeNull();
		expect(makeTimeWindow(1380, 1441)).toBeNull();
		expect(makeTimeWindow(10.5, 60)).toBeNull();
	});

	it("compares a recipe's total time with the window", () => {
		const window = { kind: "home" as const, start: 810, end: 900 };
		expect(windowMinutes(window)).toBe(90);
		expect(windowMinutes({ kind: "away" })).toBeNull();
		expect(fitTimeWindow(45, window)).toBe("fits");
		expect(fitTimeWindow(90, window)).toBe("fits");
		expect(fitTimeWindow(120, window)).toBe("too-long");
		expect(fitTimeWindow(null, window)).toBe("unknown");
		expect(fitTimeWindow(45, null)).toBe("unknown");
		expect(fitTimeWindow(45, { kind: "away" })).toBe("away");
	});
});

describe("Redom factor", () => {
	it("scales by (servings + extra) / servings", () => {
		expect(redomFactor(4, 4)).toBe(2);
		expect(redomFactor(4, 2)).toBe(1.5);
		expect(redomFactor(6, 1)).toBeCloseTo(7 / 6);
	});

	it("doubles without servings and does nothing without extra portions", () => {
		expect(redomFactor(null, 3)).toBe(2);
		expect(redomFactor(4, null)).toBe(1);
		expect(redomFactor(4, 0)).toBe(1);
		expect(redomFactor(4, -2)).toBe(1);
	});
});
