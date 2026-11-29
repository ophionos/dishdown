/**
 * Small pure helpers of the plan page and its components.
 */
import type { PlanEntryView } from '#lib/plan-types.ts';

/** The key of a plan slot: one meal type on one day, or the queue. */
export function slotKey(date: string | null, mealTypeId: number | null): string {
	return `${date ?? 'queue'}:${mealTypeId ?? 'none'}`;
}

/** "45 min", "1h30". */
export function formatMealMinutes(minutes: number): string {
	if (minutes < 60) return `${minutes} min`;
	const m = minutes % 60;
	return m === 0 ? `${Math.floor(minutes / 60)}h` : `${Math.floor(minutes / 60)}h${String(m).padStart(2, '0')}`;
}

export function entryTitle(e: PlanEntryView): string {
	return e.recipe?.title ?? e.label ?? '';
}

export function recipeHref(e: PlanEntryView): string | null {
	if (!e.recipe?.slug) return null;
	const base = `/recipes/${encodeURIComponent(e.recipe.slug)}`;
	return e.leftoversOf === null && e.scale !== 1 ? `${base}?scale=${e.scale}` : base;
}
