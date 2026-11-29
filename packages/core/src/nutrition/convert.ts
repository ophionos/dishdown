/**
 * Dishdown (#44): whole source tables to a NutritionTable. The converter
 * script (`npm run nutrition:convert`) reads and unzips the files and passes
 * the rows; everything else is here, so the tests run the same code.
 */
import type { NutrientKey, NutritionFood, NutritionTable } from "./types.ts";
import { normaliseCiqualRow, normaliseHeader, normaliseInsaRow, normaliseUsdaSrFood, USDA_NUTRIENTS, type SourceRow } from "./normalise.ts";
import { NUTRIENT_KEYS, parseNutrientValue } from "./values.ts";

type Rows = readonly (readonly string[])[];

/** The rows after the header row as records by header text. */
function records(rows: Rows, headerIndex: number): SourceRow[] {
	const header = rows[headerIndex]!;
	const out: SourceRow[] = [];
	for (const row of rows.slice(headerIndex + 1)) {
		const rec: Record<string, string> = {};
		header.forEach((h, i) => {
			if (h) rec[h] = row[i] ?? "";
		});
		out.push(rec);
	}
	return out;
}

function headerRow(rows: Rows, firstHeader: string, source: string): number {
	const i = rows.findIndex((r) => normaliseHeader(r[0] ?? "") === firstHeader);
	if (i < 0) throw new Error(`${source}: no header row starting with "${firstHeader}" was found`);
	return i;
}

function foods(rows: readonly SourceRow[], normalise: (row: SourceRow) => NutritionFood | null): NutritionFood[] {
	const out: NutritionFood[] = [];
	for (const row of rows) {
		const food = normalise(row);
		if (food) out.push(food);
	}
	return out;
}

/** The line INSA requires wherever its data is shown. */
export function insaAttribution(version: string): string {
	return `Fonte: Base de Dados da Composição de Alimentos. Instituto Nacional de Saúde Doutor Ricardo Jorge, I. P.- INSA. v ${version}`;
}

/** INSA `insa_tca.xlsx`, first sheet: a title row, then the header row ("Cod", ...). */
export function convertInsa(rows: Rows, options: { version: string }): NutritionTable {
	const h = headerRow(rows, "cod", "INSA");
	return {
		format: 1,
		source: "insa",
		title: "INSA Tabela da Composição de Alimentos",
		version: options.version,
		language: "pt-PT",
		attribution: insaAttribution(options.version),
		foods: foods(records(rows, h), (r) => normaliseInsaRow(r)),
	};
}

/** CIQUAL (English xlsx), first sheet: the header row ("alim_grp_code", ...), then the foods. */
export function convertCiqual(rows: Rows, options: { version: string }): NutritionTable {
	const h = headerRow(rows, "alim_grp_code", "CIQUAL");
	const v = options.version;
	return {
		format: 1,
		source: "ciqual",
		title: `Ciqual ${v}`,
		version: v,
		language: "en",
		attribution: `Anses. ${v}. Ciqual French food composition table ${v}.${v === "2025" ? " doi:10.5281/zenodo.17550133" : ""}`,
		foods: foods(records(rows, h), (r) => normaliseCiqualRow(r)),
	};
}

export const USDA_SR_ATTRIBUTION = "U.S. Department of Agriculture, Agricultural Research Service. FoodData Central, 2019. fdc.nal.usda.gov.";

/** USDA SR Legacy CSV files (April 2018), each with its header row. */
export function convertUsdaSr(files: { food: Rows; foodCategory: Rows; foodNutrient: Rows }): NutritionTable {
	const col = (rows: Rows, name: string) => {
		const i = (rows[0] ?? []).indexOf(name);
		if (i < 0) throw new Error(`USDA SR: column "${name}" is missing`);
		return i;
	};
	const catId = col(files.foodCategory, "id");
	const catName = col(files.foodCategory, "description");
	const categories = new Map<string, string>();
	for (const r of files.foodCategory.slice(1)) categories.set(r[catId] ?? "", r[catName] ?? "");

	const wanted = new Set<number>(Object.values(USDA_NUTRIENTS));
	const nFood = col(files.foodNutrient, "fdc_id");
	const nId = col(files.foodNutrient, "nutrient_id");
	const nAmount = col(files.foodNutrient, "amount");
	const amounts = new Map<string, Map<number, number>>();
	for (const r of files.foodNutrient.slice(1)) {
		const id = Number(r[nId]);
		if (!wanted.has(id)) continue;
		const amount = parseNutrientValue(r[nAmount] ?? "");
		if (amount === null) continue;
		const fdc = r[nFood] ?? "";
		let m = amounts.get(fdc);
		if (!m) amounts.set(fdc, (m = new Map()));
		m.set(id, amount);
	}

	const fId = col(files.food, "fdc_id");
	const fDesc = col(files.food, "description");
	const fCat = col(files.food, "food_category_id");
	const out: NutritionFood[] = [];
	for (const r of files.food.slice(1)) {
		const fdcId = r[fId] ?? "";
		const food = normaliseUsdaSrFood({
			fdcId,
			description: r[fDesc] ?? "",
			category: categories.get(r[fCat] ?? "") ?? "",
			amounts: amounts.get(fdcId) ?? new Map(),
		});
		if (food) out.push(food);
	}
	return {
		format: 1,
		source: "usda-sr",
		title: "USDA FoodData Central SR Legacy",
		version: "2018-04",
		language: "en",
		attribution: USDA_SR_ATTRIBUTION,
		foods: out,
	};
}

/** The number of foods with an unknown value, per nutrient. */
export function countUnknown(table: NutritionTable): Record<NutrientKey, number> {
	const counts = Object.fromEntries(NUTRIENT_KEYS.map((k) => [k, 0])) as Record<NutrientKey, number>;
	for (const f of table.foods) for (const k of NUTRIENT_KEYS) if (f.per100g[k] === null) counts[k]++;
	return counts;
}
