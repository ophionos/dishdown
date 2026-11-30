// Dishdown tests for the meal plan's dates, time windows and the Redom factor.
import { describe, it, expect } from "vitest";
import {
	addDays,
	daysBetween,
	eachDay,
	fitTimeWindow,
	formatPlanDate,
	formatClock,
	formatTimeWindow,
	isPlanDate,
	localDateTime,
	makeTimeWindow,
	mondayOf,
	parseClock,
	parseTimeWindow,
	mealFactor,
	mealPortions,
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

	it("gives the local date and time for a note's created key (#97)", () => {
		const lateEvening = new Date("2026-11-09T23:30:00Z");
		expect(localDateTime(lateEvening, "UTC")).toBe("2026-11-09 23:30");
		expect(localDateTime(lateEvening, "Asia/Tokyo")).toBe("2026-11-10 08:30");
		expect(localDateTime(new Date("2026-11-09T00:05:00Z"), "UTC")).toBe("2026-11-09 00:05");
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

	it("formats clocks and windows in 12 hours", () => {
		expect(formatClock(810, "24h")).toBe("13h30");
		expect(formatClock(810, "12h")).toBe("1:30 PM");
		expect(formatClock(900, "12h")).toBe("3 PM");
		expect(formatClock(545, "12h")).toBe("9:05 AM");
		expect(formatClock(0, "12h")).toBe("12 AM");
		expect(formatClock(720, "12h")).toBe("12 PM");
		expect(formatClock(1440, "12h")).toBe("12 AM");
		expect(formatTimeWindow({ kind: "home", start: 810, end: 900 }, "12h")).toBe("1:30 PM–3 PM");
		expect(formatTimeWindow({ kind: "away" }, "12h")).toBe("N/A");
	});

	it("reads clocks and windows with am and pm", () => {
		expect(parseClock("1:30 pm")).toBe(810);
		expect(parseClock("1:30PM")).toBe(810);
		expect(parseClock("1pm")).toBe(780);
		expect(parseClock("1h30pm")).toBe(810);
		expect(parseClock("12 am")).toBe(0);
		expect(parseClock("12 pm")).toBe(720);
		expect(parseClock("12:30 am")).toBe(30);
		expect(parseClock("9 AM")).toBe(540);
		expect(parseClock("13 pm")).toBeNull();
		expect(parseClock("0 am")).toBeNull();
		expect(parseClock("1:75 pm")).toBeNull();
		expect(parseTimeWindow("1:30 PM-3 PM")).toEqual({ kind: "home", start: 810, end: 900 });
		expect(parseTimeWindow("1:30 pm – 3 pm")).toEqual({ kind: "home", start: 810, end: 900 });
		expect(parseTimeWindow("1 pm to 3 pm")).toEqual({ kind: "home", start: 780, end: 900 });
		expect(parseTimeWindow("1:30 PM–3 PM")).toEqual({ kind: "home", start: 810, end: 900 });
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
	it("keeps the old values at multiplier 1 and scale 1", () => {
		expect(mealFactor(1, 1, 4, 4)).toBe(2);
		expect(mealFactor(1, 1, 4, 2)).toBe(1.5);
		expect(mealFactor(1, 1, 6, 1)).toBeCloseTo(7 / 6);
	});

	it("does not scale the extra portions", () => {
		expect(mealFactor(1, 2, 4, 2)).toBe(2.5);
		expect(mealFactor(1, 2, 6, 3)).toBe(2.5);
	});

	it("does not multiply the extra portions by the note multiplier", () => {
		expect(mealFactor(2, 1, 4, 2)).toBe(2.5);
		expect(mealFactor(2, 2, 4, 2)).toBe(4.5);
		expect(mealFactor(0, 1, 4, 2)).toBe(1.5);
	});

	it("doubles the scaled meal without servings", () => {
		expect(mealFactor(1, 1, null, 3)).toBe(2);
		expect(mealFactor(2, 3, null, 3)).toBe(12);
		expect(mealFactor(1, 1, 0, 3)).toBe(2);
	});

	it("does nothing without extra portions", () => {
		expect(mealFactor(1, 2, 4, null)).toBe(2);
		expect(mealFactor(2, 2, 4, 0)).toBe(4);
		expect(mealFactor(1, 1, 4, -2)).toBe(1);
		expect(mealFactor(1, 1, null, null)).toBe(1);
	});
});

describe("Meal portions", () => {
	it("splits eaten, extra and total", () => {
		expect(mealPortions(4, 1, 2, 2)).toEqual({ eaten: 8, extra: 2, total: 10 });
		expect(mealPortions(4, 2, 1, 2)).toEqual({ eaten: 8, extra: 2, total: 10 });
		expect(mealPortions(4, 1, 1, 4)).toEqual({ eaten: 4, extra: 4, total: 8 });
	});

	it("has no extra for null, 0 or negative portions", () => {
		expect(mealPortions(4, 1, 2, null)).toEqual({ eaten: 8, extra: 0, total: 8 });
		expect(mealPortions(4, 1, 1, 0)).toEqual({ eaten: 4, extra: 0, total: 4 });
		expect(mealPortions(4, 1, 1, -1)).toEqual({ eaten: 4, extra: 0, total: 4 });
	});

	it("is null without servings", () => {
		expect(mealPortions(null, 1, 1, 2)).toBeNull();
		expect(mealPortions(0, 1, 1, 2)).toBeNull();
	});
});
