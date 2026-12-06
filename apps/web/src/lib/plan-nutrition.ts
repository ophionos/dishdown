/**
 * Nutrition totals of the meal plan (#133). Client-safe: no server imports.
 *
 * Source: only the values saved in the recipe notes (per serving). Basis: one
 * serving per meal and per person; the scale, the note multiplier and Redom
 * portions are ignored. A leftovers entry with a recipe is a meal. The queue
 * (no date) never counts.
 */
import type { PlanDay } from '#lib/plan-types.ts';

export interface NutritionTotal {
	calories: number;
	protein: number;
	fat: number;
	carbs: number;
}

export interface DayNutrition extends NutritionTotal {
	/** Meals with no recipe, a recipe that left the index, or any of the four values missing. */
	missing: number;
	/** Meals with at least one saved value. With none, the sums mean "unknown", not zero. */
	counted: number;
}

export interface WeekNutrition extends NutritionTotal {
	/**
	 * The days with at least one counted meal: the divisor of the average. A day whose
	 * meals have no value is unknown, not zero, so it adds only to `missing`.
	 */
	days: number;
	missing: number;
}

const KEYS = ['calories', 'protein', 'fat', 'carbs'] as const;

/** The total of one day, or null when the day has no meal. */
export function dayNutrition(day: PlanDay): DayNutrition | null {
	const meals = day.entries.filter((e) => e.date !== null);
	if (meals.length === 0) return null;
	const total: DayNutrition = { calories: 0, protein: 0, fat: 0, carbs: 0, missing: 0, counted: 0 };
	for (const meal of meals) {
		const saved = meal.recipe?.nutrition ?? null;
		let complete = saved !== null;
		let any = false;
		for (const key of KEYS) {
			const value = saved?.[key] ?? null;
			if (value === null) complete = false;
			else {
				total[key] += value;
				any = true;
			}
		}
		if (!complete) total.missing += 1;
		if (any) total.counted += 1;
	}
	return total;
}

/**
 * The daily average over the days with a counted meal, or null when no day has a meal.
 * `days` is 0 when meals exist but none has a value.
 */
export function weekNutrition(days: PlanDay[]): WeekNutrition | null {
	const totals = days.map(dayNutrition).filter((d): d is DayNutrition => d !== null);
	if (totals.length === 0) return null;
	const known = totals.filter((d) => d.counted > 0);
	const sum: WeekNutrition = { calories: 0, protein: 0, fat: 0, carbs: 0, days: known.length, missing: 0 };
	for (const d of totals) sum.missing += d.missing;
	for (const d of known) for (const key of KEYS) sum[key] += d[key];
	if (known.length > 0) for (const key of KEYS) sum[key] /= known.length;
	return sum;
}
