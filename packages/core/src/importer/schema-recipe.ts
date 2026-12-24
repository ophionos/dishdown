/**
 * Maps a schema.org Recipe object (from JSON-LD or microdata) to the import
 * form's ExtractedRecipe (Dishdown's own reader, not
 * recipe-scrapers). Pure: the web server finds the object in the page.
 *
 * Every item comes out as one line of text (the form and the note keep one
 * item per line), with tags removed and entities decoded.
 */
import type { ExtractedRecipe, ImportedGroup } from "./recipe-extract-types";
import { parseImportDuration } from "./parse-import-duration";
import { parseNutrient } from "./nutrient-parse";
import { stripTags } from "./strip-tags";

export type JsonObject = Record<string, unknown>;

export function isJsonObject(value: unknown): value is JsonObject {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** "Recipe", "schema:Recipe" and "https://schema.org/Recipe" all count. */
function typeNames(node: JsonObject): string[] {
	const t = node["@type"];
	const list = Array.isArray(t) ? t : [t];
	return list.filter((x): x is string => typeof x === "string").map((x) => x.replace(/^.*[/:#]/, ""));
}

export function hasSchemaType(node: JsonObject, type: string): boolean {
	return typeNames(node).includes(type);
}

/**
 * The first Recipe node in a JSON-LD value: the value itself, an array
 * element, an `@graph` member, or a `mainEntity`. Depth-limited, because
 * pages nest WebPage → mainEntity → ItemList and so on.
 */
export function findSchemaRecipe(data: unknown, depth = 0): JsonObject | null {
	if (depth > 6) return null;
	if (Array.isArray(data)) {
		for (const item of data) {
			const found = findSchemaRecipe(item, depth + 1);
			if (found) return found;
		}
		return null;
	}
	if (!isJsonObject(data)) return null;
	if (hasSchemaType(data, "Recipe")) return data;
	for (const key of ["@graph", "mainEntity", "mainEntityOfPage", "itemListElement", "item"]) {
		const found = findSchemaRecipe(data[key], depth + 1);
		if (found) return found;
	}
	return null;
}

const NAMED_ENTITIES: Record<string, string> = {
	amp: "&", nbsp: " ", lt: "<", gt: ">", quot: '"', apos: "'",
	rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—", hellip: "…",
	deg: "°", frac12: "½", frac14: "¼", frac34: "¾", sol: "/",
	aacute: "á", agrave: "à", acirc: "â", atilde: "ã", ccedil: "ç", eacute: "é", ecirc: "ê",
	iacute: "í", oacute: "ó", ocirc: "ô", otilde: "õ", uacute: "ú",
	Aacute: "Á", Agrave: "À", Acirc: "Â", Atilde: "Ã", Ccedil: "Ç", Eacute: "É", Ecirc: "Ê",
	Iacute: "Í", Oacute: "Ó", Ocirc: "Ô", Otilde: "Õ", Uacute: "Ú",
};

function decodeEntities(text: string): string {
	return text.replace(/&(#\d+|#x[\da-f]+|[a-z]\w*);/gi, (match, body: string) => {
		if (body[0] === "#") {
			const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
			return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
		}
		return NAMED_ENTITIES[body] ?? match;
	});
}

/** One line of plain text: tags out (a `<br>` or `<p>` is a space), entities decoded, spaces collapsed. */
export function cleanSchemaText(value: unknown): string {
	if (typeof value === "number" && Number.isFinite(value)) return String(value);
	if (typeof value !== "string") return "";
	// Entities first: some sites encode their tags ("&lt;p&gt;").
	return decodeEntities(stripTags(decodeEntities(value), " "))
		.replace(/\s+/g, " ")
		.trim();
}

function firstText(value: unknown): string {
	if (Array.isArray(value)) {
		for (const v of value) {
			const t = firstText(v);
			if (t) return t;
		}
		return "";
	}
	return cleanSchemaText(value);
}

function imageUrl(value: unknown): string | null {
	if (Array.isArray(value)) {
		for (const v of value) {
			const u = imageUrl(v);
			if (u) return u;
		}
		return null;
	}
	if (typeof value === "string") return value.trim() || null;
	if (isJsonObject(value)) return imageUrl(value["url"] ?? value["contentUrl"] ?? value["@id"]);
	return null;
}

function servings(value: unknown): string | null {
	if (typeof value === "number" && Number.isFinite(value) && value > 0) return String(value);
	if (Array.isArray(value)) {
		// ["4", "4 porções"]: the fuller text, when one says more than the number.
		const texts = value.map(cleanSchemaText).filter((t) => t !== "");
		return texts.find((t) => /\D/.test(t) && /\d/.test(t)) ?? texts[0] ?? null;
	}
	return cleanSchemaText(value) || null;
}

function listOfText(value: unknown): string[] {
	if (Array.isArray(value)) return value.flatMap(listOfText);
	if (typeof value === "string") return value.split(/\r?\n|<br\s*\/?>/i).map(cleanSchemaText).filter((t) => t !== "");
	if (isJsonObject(value)) {
		const t = cleanSchemaText(value["text"] ?? value["name"]);
		return t ? [t] : [];
	}
	return [];
}

/** A step's text. Pingo Doce's HowToStep has `name: "Passo 1"` and `text`: only `text` is the step. */
function stepText(node: JsonObject): string {
	const text = cleanSchemaText(node["text"]);
	if (text) return text;
	return cleanSchemaText(node["name"] ?? node["description"]);
}

function instructionGroups(value: unknown): ImportedGroup[] {
	const groups: ImportedGroup[] = [{ name: null, items: [] }];
	const current = () => groups[groups.length - 1]!;
	const add = (v: unknown, inSection: boolean): void => {
		if (Array.isArray(v)) {
			for (const x of v) add(x, inSection);
		} else if (typeof v === "string") {
			current().items.push(...listOfText(v));
		} else if (isJsonObject(v)) {
			if (!inSection && hasSchemaType(v, "HowToSection")) {
				groups.push({ name: cleanSchemaText(v["name"]) || null, items: [] });
				add(v["itemListElement"] ?? v["steps"], true);
				// Steps after a section without a heading of their own continue in it.
			} else if (v["itemListElement"] !== undefined && !hasSchemaType(v, "HowToStep")) {
				add(v["itemListElement"], inSection);
			} else {
				const t = stepText(v);
				if (t) current().items.push(t);
			}
		}
	};
	add(value, false);
	return groups.filter((g) => g.items.length > 0);
}

function nutrient(nutrition: unknown, ...keys: string[]): number | null {
	if (!isJsonObject(nutrition)) return null;
	for (const key of keys) {
		const raw = cleanSchemaText(nutrition[key]);
		if (raw) {
			const n = parseNutrient(raw);
			if (n !== null) return n;
		}
	}
	return null;
}

/** Null when the node has no name: there is nothing to call the note. */
export function schemaRecipeToExtracted(node: JsonObject, sourceUrl: string): ExtractedRecipe | null {
	const title = firstText(node["name"] ?? node["headline"]);
	if (!title) return null;
	const ingredients = listOfText(node["recipeIngredient"] ?? node["ingredients"]);
	return {
		title,
		description: firstText(node["description"]),
		heroImage: imageUrl(node["image"] ?? node["thumbnailUrl"]),
		servings: servings(node["recipeYield"] ?? node["yield"]),
		prepTime: parseImportDuration(node["prepTime"]),
		cookTime: parseImportDuration(node["cookTime"]),
		totalTime: parseImportDuration(node["totalTime"]),
		ingredientGroups: ingredients.length > 0 ? [{ name: null, items: ingredients }] : [],
		instructionGroups: instructionGroups(node["recipeInstructions"]),
		notesGroups: [],
		sourceUrl,
		calories: nutrient(node["nutrition"], "calories", "calorieContent"),
		protein: nutrient(node["nutrition"], "proteinContent", "protein"),
		fat: nutrient(node["nutrition"], "fatContent", "fat"),
		carbs: nutrient(node["nutrition"], "carbohydrateContent", "carbs"),
	};
}
