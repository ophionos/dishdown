// Dishdown (#44): whole tables, as the converter script builds them. The rows are
// small and hand-written in the layout of the real files, not copies of the data.
import { describe, it, expect } from "vitest";
import { convertCiqual, convertInsa, convertUsdaSr, countUnknown } from "../../src/nutrition/convert";
import { parseCsv } from "../../src/nutrition/csv";

describe("convertInsa", () => {
	const rows = [
		["", "", "Grupo e subgrupos\n (Classificação FoodEx2 Níveis 1 a 3)", "", "", "Valores\npor 100 g de parte edível"],
		["Cod", "Nome do alimento", "Nível 1 ", "Nível 2", "Nível 3 ", "Energia\r\n[kcal] ", "Lípidos\r\n[g]", "Hidratos de carbono \r\n[g]", "Sal  \r\n[g]", "Fibra  \r\n[g]", "Proteínas \r\n[g]", "Sódio \r\n[mg]"],
		["1", "Grão cru", "Leguminosas", "", "", "330", "6", "45", "0", "12", "20", "20"],
		["2", "Sopa de legumes", "Pratos", "", "", "40", "1.1000000000000001", "5", "", "1", "1", ""],
		["", "", "", "", "", "", "", "", "", "", "", ""],
	];

	it("finds the header row, reads the foods and carries the attribution with the version", () => {
		const table = convertInsa(rows, { version: "7.0" });
		expect(table).toMatchObject({ format: 1, source: "insa", language: "pt-PT", version: "7.0" });
		expect(table.attribution).toBe("Fonte: Base de Dados da Composição de Alimentos. Instituto Nacional de Saúde Doutor Ricardo Jorge, I. P.- INSA. v 7.0");
		expect(table.foods.map((f) => [f.id, f.name, f.raw, f.per100g.energyKcal, f.per100g.salt])).toEqual([
			["1", "Grão cru", true, 338, 0],
			["2", "Sopa de legumes", null, 35.9, null],
		]);
	});

	it("refuses a sheet without the header row", () => {
		expect(() => convertInsa([["x", "y"]], { version: "7.0" })).toThrow(/header/i);
	});
});

describe("convertCiqual", () => {
	const header = [
		"alim_grp_code",
		"alim_grp_nom_eng",
		"alim_ssgrp_nom_eng",
		"alim_code",
		"alim_nom_eng",
		"Protein,\r\ncrude, N\r\nx 6.25 (g\r\n100g)",
		"Carbohydrate\r\n(g\r\n100g)",
		"Fat (g\r\n100g)",
		"Fibres\r\n(g\r\n100g)",
		"Salt (g\r\n100g)",
		"Sodium\r\n(mg\r\n100g)",
	];

	it("reads the foods from the first row on, with the citation for 2025", () => {
		const table = convertCiqual(
			[header, ["00", "", "", "1", "Dish (average)", "5", "20", "5", "2", "0,8", "320"], ["02", "cereals", "rice", "2", "Rice, white, raw", "7", "78", "0,5", "1", "traces", "-"]],
			{ version: "2025" },
		);
		expect(table).toMatchObject({ format: 1, source: "ciqual", language: "en", version: "2025" });
		expect(table.attribution).toContain("Ciqual French food composition table 2025");
		expect(table.foods.map((f) => [f.id, f.group, f.raw, f.per100g.energyKcal])).toEqual([
			["1", "", null, 149],
			["2", "rice", true, 346.5],
		]);
	});
});

describe("convertUsdaSr", () => {
	const food = parseCsv(
		'"fdc_id","data_type","description","food_category_id","publication_date"\r\n' +
			'"11","sr_legacy_food","Rice, white, raw","20","2019-04-01"\r\n' +
			'"12","sr_legacy_food","Water, tap","14","2019-04-01"\r\n',
	);
	const foodCategory = parseCsv('"id","code","description"\n"14","1400","Beverages"\n"20","2000","Cereal Grains and Pasta"\n');
	const foodNutrient = parseCsv(
		'"id","fdc_id","nutrient_id","amount","data_points"\n' +
			'"1","11","1003","7","1"\n"2","11","1004","0.5","1"\n"3","11","1005","80","1"\n"4","11","1079","2","1"\n"5","11","1093","4","1"\n' +
			'"6","11","1008","360","1"\n"7","12","1093","4","1"\n"8","12","1003","",""\n',
	);

	it("joins the foods, their category and their nutrients", () => {
		const table = convertUsdaSr({ food, foodCategory, foodNutrient });
		expect(table).toMatchObject({ format: 1, source: "usda-sr", language: "en" });
		expect(table.attribution).toContain("FoodData Central");
		expect(table.foods).toEqual([
			{ id: "11", name: "Rice, white, raw", group: "Cereal Grains and Pasta", raw: true, per100g: { energyKcal: 348.5, protein: 7, fat: 0.5, carbs: 78, fibre: 2, salt: 0.01 } },
			{ id: "12", name: "Water, tap", group: "Beverages", raw: null, per100g: { energyKcal: null, protein: null, fat: null, carbs: null, fibre: null, salt: 0.01 } },
		]);
	});

	it("counts the unknown values per nutrient", () => {
		expect(countUnknown(convertUsdaSr({ food, foodCategory, foodNutrient }))).toEqual({ energyKcal: 1, protein: 1, fat: 1, carbs: 1, fibre: 1, salt: 0 });
	});
});
