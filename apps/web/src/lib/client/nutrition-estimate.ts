/**
 * Pure logic of the edit form's nutrition estimate (#44): the values that
 * "Use these values" puts into the form, and the attribution lines the panel
 * must show (INSA requires its line wherever its data is shown, so a source
 * whose foods are only proposed or found by a search is named too).
 */
import { stripListMarkers, stripMarkdownEmphasis } from '@dishdown/core';
import type { NutrientValues, NutritionAnswer, NutritionSourceRef } from '#lib/nutrition-types.ts';
import type { NUTRITION_KEYS } from './edit-form.ts';

type FormKey = (typeof NUTRITION_KEYS)[number];

// `[[target|label]]` or `[[target]]`, and `[label](target)`: the panel shows the label.
const WIKILINK = /\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g;
const MD_LINK = /\[([^\]]*)\]\([^)]*\)/g;

/**
 * A source line as plain text, as the recipe page shows it (#92): no list
 * marker, no emphasis, the label of a link. The answer's `text` is the line as
 * written, with its Markdown.
 */
export function lineText(raw: string): string {
	const links = raw.replace(WIKILINK, (_m, target: string, label?: string) => label ?? target).replace(MD_LINK, '$1');
	return stripMarkdownEmphasis(stripListMarkers(links));
}

/** The values the panel shows: per serving, or the total when the note has no servings. */
export function shownValues(answer: Pick<NutritionAnswer, 'perServing' | 'total'>): { values: NutrientValues; perServing: boolean } {
	return answer.perServing ? { values: answer.perServing, perServing: true } : { values: answer.total, perServing: false };
}

const FIELDS: readonly [FormKey, keyof NutrientValues][] = [
	['caloriesProperty', 'energyKcal'],
	['proteinProperty', 'protein'],
	['fatProperty', 'fat'],
	['carbsProperty', 'carbs']
];

/**
 * The form's text for each known value: kcal whole, grams to 1 decimal. A null value is left out.
 * The note's fields are per serving, so without servings (only a total) nothing is given.
 */
export function estimateFormValues(answer: Pick<NutritionAnswer, 'perServing' | 'total'>): Partial<Record<FormKey, string>> {
	const out: Partial<Record<FormKey, string>> = {};
	const values = answer.perServing;
	if (!values) return out;
	for (const [field, key] of FIELDS) {
		const v = values[key];
		if (v === null) continue;
		out[field] = String(key === 'energyKcal' ? Math.round(v) : Math.round(v * 10) / 10);
	}
	return out;
}

/**
 * The sources to credit: those of the counted lines, then each enabled source
 * whose foods the panel shows (proposals, and `shown`: the source of open search results).
 */
export function attributionRefs(answer: Pick<NutritionAnswer, 'sources' | 'enabled' | 'lines'>, shown: readonly string[]): NutritionSourceRef[] {
	const ids = new Set(answer.sources.map((s) => s.id));
	for (const line of answer.lines) for (const p of line.proposals) ids.add(p.source);
	for (const id of shown) ids.add(id);
	const out = [...answer.sources];
	for (const ref of answer.enabled) if (ids.has(ref.id) && !out.some((r) => r.id === ref.id)) out.push(ref);
	return out;
}
