/** Converts one import unit to an ExtractedRecipe by its detected format. */
import type { ExtractedRecipe } from "../recipe-extract-types";
import { mealieToExtracted } from "./adapters/mealie-to-extracted";
import { schemaOrgToExtracted } from "./adapters/schema-org-to-extracted";
import { detectFormat } from "./file-import-detect";
import type { ImportUnit } from "./file-import-types";

/** Null when the unit holds no usable recipe (unknown format, or no title). */
export function convertUnit(unit: ImportUnit): ExtractedRecipe | null {
	const format = detectFormat(unit.data);
	if (format === "mealie") return mealieToExtracted(unit.data);
	if (format === "schema-org") return schemaOrgToExtracted(unit.data);
	return null;
}
