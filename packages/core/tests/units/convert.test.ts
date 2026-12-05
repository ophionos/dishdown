// Dishdown (#130): one conversion for the whole app, and the reader's units.
import { describe, expect, it } from "vitest";
import { convertQuantity, displayAmount, displayTemperatures, parseUnitSystem, roundUs, type UnitSystem } from "../../src/units/convert";
import { densityOf } from "../../src/units/densities";

const FLOUR = densityOf("flour");
const MILK = densityOf("milk");

function show(quantity: number, unit: string, system: UnitSystem, food: string | null = null, locale = "en", quantityMin?: number) {
	const input = quantityMin === undefined ? { quantity, unit } : { quantity, quantityMin, unit };
	return displayAmount(input, system, { locale, density: food === null ? null : densityOf(food) });
}

describe("parseUnitSystem", () => {
	it("is as-written for anything it does not know, so an update changes nothing", () => {
		expect(parseUnitSystem("metric")).toBe("metric");
		expect(parseUnitSystem("us")).toBe("us");
		expect(parseUnitSystem(undefined)).toBe("as-written");
		expect(parseUnitSystem("imperial")).toBe("as-written");
	});
});

describe("convertQuantity", () => {
	it("converts within mass and within volume", () => {
		expect(convertQuantity(1.5, "kg", "g", null)).toBe(1500);
		expect(convertQuantity(2, "c. sopa", "ml", null)).toBe(30);
		expect(convertQuantity(1, "lb", "oz", null)).toBeCloseTo(16, 9);
		expect(convertQuantity(1, "cup", "ml", null)).toBeCloseTo(236.588, 3);
	});

	it("crosses mass and volume only with a density", () => {
		expect(convertQuantity(1, "cup", "g", FLOUR)).toBeCloseTo(125, 9);
		expect(convertQuantity(125, "g", "cup", FLOUR)).toBeCloseTo(1, 9);
		expect(convertQuantity(1, "cup", "g", null)).toBeNull();
	});

	it("never converts a count, a glass or an unknown unit", () => {
		expect(convertQuantity(2, "dente", "g", null)).toBeNull();
		expect(convertQuantity(1, "copo", "ml", MILK)).toBeNull();
		expect(convertQuantity(2, "", "g", FLOUR)).toBeNull();
	});
});

describe("displayAmount, metric", () => {
	it("weighs a US volume of a weighed food", () => {
		expect(show(1, "cup", "metric", "flour")).toEqual({ quantity: 125, unit: "g" });
		expect(show(1, "chávena", "metric", "farinha", "pt-PT")).toEqual({ quantity: 125, unit: "g" });
		expect(show(3, "cup", "metric", "sugar", "en", 2)).toEqual({ quantity: 600, quantityMin: 400, unit: "g" });
	});

	it("keeps a poured food or an unknown food in millilitres", () => {
		expect(show(1, "cup", "metric", "milk")).toEqual({ quantity: 235, unit: "ml" });
		expect(show(1, "cup", "metric", "stock")).toEqual({ quantity: 235, unit: "ml" });
		expect(show(5, "cup", "metric", "water")).toEqual({ quantity: 1.2, unit: "l" });
		expect(show(8, "fl oz", "metric")).toEqual({ quantity: 235, unit: "ml" });
	});

	it("turns ounces and pounds into grams or kilograms", () => {
		expect(show(8, "oz", "metric", "cheese")).toEqual({ quantity: 225, unit: "g" });
		expect(show(2, "lb", "metric")).toEqual({ quantity: 905, unit: "g" });
		expect(show(3, "lb", "metric")).toEqual({ quantity: 1.35, unit: "kg" });
	});

	it("shows spoons, metric amounts, counts and glasses as written", () => {
		expect(show(2, "tbsp", "metric", "flour")).toBeNull();
		expect(show(2, "c. sopa", "metric", "farinha", "pt-PT")).toBeNull();
		expect(show(200, "g", "metric", "flour")).toBeNull();
		expect(show(2, "dl", "metric", "leite")).toBeNull();
		expect(show(2, "", "metric", "eggs")).toBeNull();
		expect(show(1, "copo", "metric", "leite", "pt-PT")).toBeNull();
	});

	it("uses the author's own metric second measure", () => {
		const input = { quantity: 1, unit: "cup", alt: { quantity: 130, unit: "g" } };
		expect(displayAmount(input, "metric", { locale: "en", density: FLOUR })).toEqual({ quantity: 130, unit: "g" });
	});

	it("shows nothing new without an amount", () => {
		expect(displayAmount({ quantity: null, unit: "cup" }, "metric", { locale: "en", density: FLOUR })).toBeNull();
	});
});

describe("displayAmount, US", () => {
	it("measures grams of a weighed food in cups, in the recipe's own words", () => {
		expect(show(250, "g", "us", "flour")).toEqual({ quantity: 2, unit: "cup" });
		expect(show(200, "g", "us", "farinha", "pt-PT")).toEqual({ quantity: 1.5, unit: "chávena" });
		expect(show(1, "kg", "us", "flour")).toEqual({ quantity: 8, unit: "cup" });
		expect(show(10, "g", "us", "sugar")).toEqual({ quantity: 7 / 3, unit: "tsp" });
	});

	it("weighs other grams in ounces, and pounds from one pound", () => {
		expect(show(250, "g", "us", "cheese")).toEqual({ quantity: 8.75, unit: "oz" });
		expect(show(500, "g", "us", "carne")).toEqual({ quantity: 1, unit: "lb" });
		expect(show(1.5, "kg", "us")).toEqual({ quantity: 3.25, unit: "lb" });
	});

	it("measures millilitres in teaspoons, tablespoons or cups", () => {
		expect(show(5, "ml", "us", "vanilla")).toEqual({ quantity: 1, unit: "tsp" });
		expect(show(30, "ml", "us", "milk")).toEqual({ quantity: 2, unit: "tbsp" });
		expect(show(250, "ml", "us", "milk")).toEqual({ quantity: 1, unit: "cup" });
		expect(show(1, "l", "us", "água", "pt-PT")).toEqual({ quantity: 4.25, unit: "chávena" });
		expect(show(2, "dl", "us", "leite", "pt-PT")).toEqual({ quantity: 0.75, unit: "chávena" });
		expect(show(3, "dl", "us", "milk", "en", 2)).toEqual({ quantity: 1.25, quantityMin: 0.75, unit: "cup" });
	});

	it("shows US amounts, spoons, milligrams and a Portuguese cup as written", () => {
		expect(show(1, "cup", "us", "flour")).toBeNull();
		expect(show(8, "oz", "us")).toBeNull();
		expect(show(1, "c. chá", "us", "sal", "pt-PT")).toBeNull();
		expect(show(500, "mg", "us", "açafrão", "pt-PT")).toBeNull();
		expect(show(1, "chávena", "us", "farinha", "pt-PT")).toBeNull();
	});
});

describe("displayAmount, as written", () => {
	it("never converts", () => {
		expect(show(1, "cup", "as-written", "flour")).toBeNull();
		expect(show(250, "g", "as-written", "flour")).toBeNull();
	});
});

describe("roundUs", () => {
	it("takes the nearest quarter or third below 10, whole numbers above", () => {
		expect(roundUs(1.6)).toBeCloseTo(5 / 3, 9);
		expect(roundUs(1.55)).toBe(1.5);
		expect(roundUs(0.3)).toBeCloseTo(1 / 3, 9);
		expect(roundUs(0.05)).toBe(0.125);
		expect(roundUs(12.4)).toBe(12);
		expect(roundUs(3.307, false)).toBe(3.25);
	});
});

describe("displayTemperatures", () => {
	it("gives °C in metric, to 5", () => {
		expect(displayTemperatures("Bake at 350 °F for 20 min", "metric", "en")).toBe("Bake at 175 °C for 20 min");
		expect(displayTemperatures("Bake at 350°F.", "metric", "en")).toBe("Bake at 175 °C.");
		expect(displayTemperatures("Heat to 400 degrees F", "metric", "en")).toBe("Heat to 205 °C");
	});

	it("gives °F in US, ovens to 25 and lower temperatures to 5", () => {
		expect(displayTemperatures("Forno a 180 °C.", "us", "pt-PT")).toBe("Forno a 350 °F.");
		expect(displayTemperatures("Forno a 200 graus", "us", "pt-PT")).toBe("Forno a 400 °F");
		expect(displayTemperatures("Forno a 180º durante 20 min", "us", "pt-PT")).toBe("Forno a 350 °F durante 20 min");
		expect(displayTemperatures("Cook to 63 °C inside", "us", "en")).toBe("Cook to 145 °F inside");
		expect(displayTemperatures("<p>Forno a 220 ºC.</p>", "us", "pt-PT")).toBe("<p>Forno a 425 °F.</p>");
	});

	it("leaves text alone that already gives the target scale, or has no temperature", () => {
		expect(displayTemperatures("180 °C (350 °F)", "us", "en")).toBe("180 °C (350 °F)");
		expect(displayTemperatures("180 °C (350 °F)", "metric", "en")).toBe("180 °C (350 °F)");
		expect(displayTemperatures("Mix 2 cups", "us", "en")).toBe("Mix 2 cups");
		expect(displayTemperatures("Bake at 350 °F", "as-written", "en")).toBe("Bake at 350 °F");
	});

	it("reads a bare degree sign as Celsius in pt-PT only, and never an ordinal", () => {
		expect(displayTemperatures("Bake at 180° for 20 min", "us", "en")).toBe("Bake at 180° for 20 min");
		expect(displayTemperatures("No 10º passo, forno a 180º", "us", "pt-PT")).toBe("No 10º passo, forno a 350 °F");
	});

	it("keeps CRLF line endings", () => {
		expect(displayTemperatures("Forno a 180 °C\r\nDepois 200 °C\r\n", "us", "pt-PT")).toBe("Forno a 350 °F\r\nDepois 400 °F\r\n");
	});
});
