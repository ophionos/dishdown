/**
 * The shopping list as a pure function of its contributions. Written for Dishdown; the merge rule comes from the plugin's
 * mergeIntoGroceryText.
 *
 * The plugin kept the quantities in a Markdown note and only a side table of
 * where they came from. Removing a recipe subtracted its amount from the note,
 * which lost data in two ways: a line was deleted whenever either amount was
 * null (remove one of two recipes with "sal q.b." and the salt was gone), and
 * the history matched records by `quantity ===`, which breaks on scaled floats.
 * Dishdown stores one row per contribution and derives the list from the rows
 * on every read, so a removal is a row delete and nothing has to be undone.
 */
import type {
	GroceryContributionSource,
	GroceryItem,
	GroceryItemSource,
	ParsedIngredient,
} from "../types";
import { ingredientKey } from "../parser/ingredient-clean";
import type { ExpandedIngredient } from "./recipe-refs";
import { formatQuantity } from "../parser/quantity-format";
import { decimalSeparatorFor, localiseDecimals } from "../parser/decimal-locale";
import { unitForAmount } from "../parser/locales/unit-plurals";
import { convertQuantity, displayAmount } from "../units/convert";
import { mergeUnit } from "../units/measures";
import type { AmountUnits } from "../recipe-export/rescale-ingredient-line";
import { categorize, categoryTable, foldForCategory, type CategorizeOptions } from "./category-match";
import { aisleOverrideFor, type AisleOverride } from "./aisles";
import { scaleNameAmounts, sumNameAmounts, type ScaleNameOptions } from "../recipe-export/scale-name-amounts";

/** A second amount in a list name keeps the author's "-" range and the locale's decimal mark. */
function nameAmountOptions(locale: string): ScaleNameOptions {
	return { locale, rangeSeparator: "-", decimalSeparator: decimalSeparatorFor(locale) };
}

/** One ingredient line's share of the list, as stored. */
export interface GroceryContribution {
	/** Stable id from storage. */
	id: string;
	source: GroceryContributionSource;
	/** ingredientKey(name, unit), computed when the row was written. */
	key: string;
	name: string;
	unit: string;
	/** The amount already scaled, or null ("sal q.b."). */
	quantity: number | null;
	/** A category the user chose for a manual item, or null. */
	categoryOverride: string | null;
}

export interface GroceryCheck {
	checked: boolean;
	/** User id. Null in auth mode "none". */
	by: string | null;
}

/**
 * The plugin's merge rule: two amounts add up; when only one exists, it is
 * kept; when neither exists, the result is null.
 */
export function sumQuantities(a: number | null, b: number | null): number | null {
	if (a !== null && b !== null) return roundQuantity(a + b);
	return a ?? b;
}

/** Three decimals: enough for any shop amount, and it hides float noise from scaling. */
export function roundQuantity(n: number): number {
	return Math.round(n * 1000) / 1000;
}

/** An amount with its unit, as a contribution or an item has it. */
export interface UnitAmount {
	quantity: number | null;
	unit: string;
}

/**
 * Dishdown (#130): two amounts of one key, added. In one unit (case folded),
 * the plugin's rule (`sumQuantities`) in that unit. In two units of one merge
 * unit ("kg" and "g", "cup" and "ml"), both in grams or millilitres, shown in
 * kilograms or litres from 1000. Never with a density: a key never mixes mass
 * and volume. An amount without a quantity adds nothing and keeps no unit.
 */
export function addAmounts(a: UnitAmount, b: UnitAmount): UnitAmount {
	if (a.unit.toLowerCase() === b.unit.toLowerCase()) {
		const quantity = sumQuantities(a.quantity, b.quantity);
		// A sum in grams or millilitres shows as a mixed sum does, kg or l from 1000 (#167).
		const base = a.unit.toLowerCase();
		if (quantity !== null && quantity >= 1000 && (base === "g" || base === "ml")) {
			return { quantity: roundQuantity(quantity / 1000), unit: base === "g" ? "kg" : "l" };
		}
		return { quantity, unit: a.unit };
	}
	if (a.quantity === null) return b.quantity === null ? a : b;
	if (b.quantity === null) return a;
	const base = mergeUnit(a.unit);
	const x = convertQuantity(a.quantity, a.unit, base, null);
	const y = convertQuantity(b.quantity, b.unit, base, null);
	// Not reached for two amounts of one key; kept so a bad caller loses nothing.
	if (x === null || y === null || mergeUnit(b.unit) !== base) return { quantity: sumQuantities(a.quantity, b.quantity), unit: a.unit };
	const sum = x + y;
	if (sum >= 1000) return { quantity: roundQuantity(sum / 1000), unit: base === "g" ? "kg" : "l" };
	return { quantity: roundQuantity(sum), unit: base };
}

/** One line a recipe adds to the list, before it gets an id and a source. */
export interface ContributionLine {
	key: string;
	name: string;
	unit: string;
	quantity: number | null;
}

/**
 * The lines a recipe adds at a scale factor (the note's multiplier times the
 * reader's scale). Lines without a name are skipped. Two lines with one key in
 * the same recipe ("2 ovos" for the dough, "1 ovo" for the glaze) add up; the
 * plugin kept only the first.
 */
export function recipeContributionLines(
	lines: readonly (ParsedIngredient | null)[],
	factor: number,
	options: { locale: string },
): ContributionLine[] {
	const own: ExpandedIngredient[] = [];
	for (const p of lines) if (p) own.push({ parsed: p, factor: 1, via: null });
	return expandedContributionLines(own, factor, options);
}

/**
 * Dishdown (#36): the same, for lines that `expandRecipeRefs` gave. Each line
 * is scaled by the recipe factor times its own factor (the batches of a
 * linked recipe), and lines with one key add up across the linked recipes.
 */
export function expandedContributionLines(
	lines: readonly ExpandedIngredient[],
	factor: number,
	options: { locale: string },
): ContributionLine[] {
	const base = factor > 0 && Number.isFinite(factor) ? factor : 1;
	const nameOptions = nameAmountOptions(options.locale);
	const byKey = new Map<string, ContributionLine>();
	for (const { parsed: p, factor: own } of lines) {
		if (!p.name) continue;
		const f = base * own;
		// Dishdown (#1): the key comes from the unscaled name, so a second amount
		// ("ovos + 2 gemas") never splits one item by scale; the name shows it scaled.
		const key = ingredientKey(p.name, p.unit);
		const name = scaleNameAmounts(p.name, f, nameOptions);
		const quantity = p.quantity === null ? null : roundQuantity(p.quantity * f);
		const prev = byKey.get(key);
		if (prev) {
			const sum = addAmounts(prev, { quantity, unit: p.unit });
			prev.quantity = sum.quantity;
			prev.unit = sum.unit;
			prev.name = sumNameAmounts(prev.name, name, nameOptions);
		} else byKey.set(key, { key, name, unit: p.unit, quantity });
	}
	return [...byKey.values()];
}

function sourceOf(c: GroceryContribution): GroceryItemSource {
	return c.source.kind === "recipe"
		? { kind: "recipe", label: c.source.title, path: c.source.path, quantity: c.quantity }
		: { kind: "manual", label: "", quantity: c.quantity };
}

function collator(locale: string): Intl.Collator {
	try {
		return new Intl.Collator(locale, { sensitivity: "base", numeric: true });
	} catch {
		return new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
	}
}

export interface ConsolidateOptions extends CategorizeOptions {
	/** The household's aisle overrides (`parseAisles`, #137). */
	aisles?: readonly AisleOverride[];
	/**
	 * The aisles in list order (`aisleOrder`, #145), "Other" last. Without it,
	 * the locale's order. An aisle it does not name goes just before "Other".
	 */
	aisleOrder?: readonly string[];
}

/**
 * The consolidated list: one item per key, in the household's aisle order
 * (#145) or the locale's category order,
 * then by name. The name, unit and order of sources follow the contributions'
 * order (oldest first, as storage returns them). A manual item's category
 * override wins, then the household's aisle for the item's name (`aisles.md`,
 * #137), then the dictionary.
 */
export function consolidateGrocery(
	contributions: readonly GroceryContribution[],
	checks: ReadonlyMap<string, GroceryCheck>,
	options: ConsolidateOptions,
): GroceryItem[] {
	const byKey = new Map<string, GroceryItem>();
	const overrides = new Map<string, string>();
	// The unit of each source's quantity, to show it in the item's unit at the end (#130).
	const sourceUnits = new Map<GroceryItem, string[]>();
	const nameOptions = nameAmountOptions(options.locale);
	for (const c of contributions) {
		if (c.categoryOverride && !overrides.has(c.key)) overrides.set(c.key, c.categoryOverride);
		const item = byKey.get(c.key);
		if (item) {
			// One key holds one item's mass or volume in any unit (#130): "1 kg" + "200 g" is 1.2 kg.
			const sum = addAmounts(item, c);
			item.quantity = sum.quantity;
			item.unit = sum.unit;
			item.name = sumNameAmounts(item.name, c.name, nameOptions);
			item.sources.push(sourceOf(c));
			sourceUnits.get(item)!.push(c.unit);
			continue;
		}
		const check = checks.get(c.key);
		const created: GroceryItem = {
			key: c.key,
			name: c.name,
			unit: c.unit,
			quantity: c.quantity,
			category: "",
			sources: [sourceOf(c)],
			checked: check?.checked ?? false,
			checkedBy: check?.checked ? check.by : null,
		};
		byKey.set(c.key, created);
		sourceUnits.set(created, [c.unit]);
	}

	const items = [...byKey.values()];
	for (const [item, units] of sourceUnits) {
		units.forEach((unit, i) => {
			const source = item.sources[i]!;
			if (source.quantity === null || unit.toLowerCase() === item.unit.toLowerCase()) return;
			const q = convertQuantity(source.quantity, unit, item.unit, null);
			if (q !== null) source.quantity = roundQuantity(q);
		});
	}
	for (const item of items) {
		const keyName = item.key.slice(0, item.key.lastIndexOf("|"));
		item.category =
			overrides.get(item.key) ?? (options.aisles?.length ? aisleOverrideFor(keyName, options.aisles) : null) ?? categorize(item.name, options);
	}

	const { order, other } = categoryTable(options.locale);
	// A category the table does not know (from an override or a tag) goes
	// after the known ones and before "Other", which stays last.
	const household = options.aisleOrder ? new Map(options.aisleOrder.map((a, i) => [foldForCategory(a), i])) : null;
	const rank = (c: string) => {
		if (c === other) return Number.MAX_SAFE_INTEGER;
		if (household) return household.get(foldForCategory(c)) ?? household.size;
		const i = order.indexOf(c);
		return i >= 0 ? i : order.length;
	};
	const cmp = collator(options.locale);
	return items.sort(
		(a, b) => rank(a.category) - rank(b.category) || cmp.compare(a.category, b.category) || cmp.compare(a.name, b.name),
	);
}

export type GroceryGrouping = "category" | "recipe";

export interface GroceryGroup {
	/** Category name, recipe title, or "" for manual items in "recipe" grouping. */
	name: string;
	items: GroceryItem[];
}

/**
 * Groups a consolidated list. By category, in list order. By recipe, an item
 * appears under every recipe that needs it, recipes by title, manual items
 * last under the name "".
 */
export function groupGroceryItems(items: readonly GroceryItem[], grouping: GroceryGrouping, locale: string): GroceryGroup[] {
	const groups = new Map<string, GroceryItem[]>();
	const add = (name: string, item: GroceryItem) => {
		const list = groups.get(name);
		if (list) {
			if (!list.includes(item)) list.push(item);
		} else groups.set(name, [item]);
	};
	for (const item of items) {
		if (grouping === "category") add(item.category, item);
		else for (const s of item.sources) add(s.kind === "recipe" ? s.label : "", item);
	}
	const result = [...groups].map(([name, list]) => ({ name, items: list }));
	if (grouping === "recipe") {
		const cmp = collator(locale);
		result.sort((a, b) => (a.name === "" ? 1 : 0) - (b.name === "" ? 1 : 0) || cmp.compare(a.name, b.name));
	}
	return result;
}

/**
 * "1,5 kg", "2 dentes", "1/2 c. chá", or "" without an amount. Decimals in the
 * locale's separator. With `units` (#130), the amount is in the reader's units.
 */
export function formatGroceryAmount(quantity: number | null, unit: string, locale: string, units?: AmountUnits): string {
	if (units && quantity !== null) {
		const converted = displayAmount({ quantity, unit }, units.system, { locale, density: units.density });
		if (converted) return formatGroceryAmount(converted.quantity, converted.unit, locale);
	}
	const qty = formatQuantity(quantity, unit);
	if (!qty) return "";
	const shown = unitForAmount(unit, quantity, locale);
	return localiseDecimals(shown ? `${qty} ${shown}` : qty, decimalSeparatorFor(locale));
}

/** "grão de bico" -> "Grão de bico". The plugin title-cased every word, which is wrong in Portuguese. */
export function capitalizeFirst(text: string): string {
	return text.charAt(0).toLocaleUpperCase() + text.slice(1);
}
