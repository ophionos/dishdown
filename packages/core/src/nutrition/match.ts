/**
 * Dishdown (#44): candidate foods for an ingredient name, from one table. The
 * user confirms a candidate; nothing here guesses a final match, and there are
 * no network calls.
 */
import type { NutritionFood, NutritionTable } from "./types.ts";

function words(text: string): string[] {
	return text
		.normalize("NFD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.split(/[^\p{L}\p{N}]+/u)
		.filter((w) => w);
}

/** Words that only say the entry is raw; they never count as extra words. */
const RAW_MARKERS = new Set(["cru", "crua", "crus", "cruas", "raw"]);

/**
 * The token and its singular forms: the parser keeps plurals ("ovos",
 * "limões", "potatoes"), and the tables name one ("Ovo", "Limão", "Potato").
 * Accents are already gone, so "ões" is "oes".
 */
function forms(token: string): string[] {
	const out = [token];
	if (token.length > 4 && token.endsWith("oes")) out.push(`${token.slice(0, -3)}ao`);
	if (token.length > 4 && token.endsWith("es")) out.push(token.slice(0, -2));
	if (token.length > 3 && token.endsWith("s")) out.push(token.slice(0, -1));
	return out;
}

const startsWithAny = (word: string, prefixes: readonly string[]): boolean => prefixes.some((p) => word.startsWith(p));

/**
 * Foods whose name has a word starting with every query token, or with its
 * singular (case and
 * accents ignored). Ranked: the tokens match the first words of the name in
 * order, then raw entries (recipes list raw ingredients), then fewer extra
 * words (raw markers not counted), then table order.
 */
export function nutritionCandidates(query: string, table: NutritionTable, limit = 10): NutritionFood[] {
	const tokens = words(query);
	if (tokens.length === 0 || limit <= 0) return [];
	const variants = tokens.map((t) => forms(t));
	const hits: { food: NutritionFood; atStart: boolean; extra: number; index: number }[] = [];
	table.foods.forEach((food, index) => {
		const name = words(food.name);
		if (!variants.every((v) => name.some((w) => startsWithAny(w, v)))) return;
		const atStart = variants.every((v, i) => (name[i] === undefined ? false : startsWithAny(name[i], v)));
		const counted = name.filter((w) => !RAW_MARKERS.has(w)).length;
		hits.push({ food, atStart, extra: Math.max(0, counted - tokens.length), index });
	});
	hits.sort(
		(a, b) =>
			Number(b.atStart) - Number(a.atStart) ||
			Number(b.food.raw === true) - Number(a.food.raw === true) ||
			a.extra - b.extra ||
			a.index - b.index,
	);
	return hits.slice(0, limit).map((h) => h.food);
}
