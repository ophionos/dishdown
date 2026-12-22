/**
 * Dishdown (#132): what "Mark as cooked" takes from the pantry. The plan pairs
 * each ingredient of the recipe, at the scale cooked, with the pantry lines of
 * its name that have an amount (`applyPantry` matches the same way). One row
 * per (ingredient, pantry line); a line that does not hold the whole amount
 * passes the rest to the next line of that name, in note order.
 *
 * The amount converts with the app's one conversion (units/convert.ts). A row
 * whose units do not convert (`lata` against `g`) takes nothing: `take` and
 * `left` are null, and the rest of the amount goes on to the next line.
 *
 * Nothing here writes: `pantryUseEdits` turns the rows the user kept into line
 * edits, and `takeFromPantry` (pantry-edit.ts) writes them.
 */
import { ingredientKey } from "../parser/ingredient-clean";
import { convertQuantity } from "../units/convert";
import { densityOf, type DensityOverride } from "../units/densities";
import type { ContributionLine } from "./grocery-list";
import { roundQuantity } from "./grocery-list";
import { nameOfKey, type PantryLine } from "./pantry";
import { canSetPantryAmount, type PantryLineRef } from "./pantry-edit";

export interface PantryUseRow {
	/** The ingredient's grocery key. */
	key: string;
	/** The ingredient's name, as the list shows it. */
	name: string;
	/** The ingredient's whole amount at the scale cooked. */
	need: { quantity: number; unit: string };
	/** The pantry line, as read. */
	line: PantryLineRef;
	/** The line's amount, in its own unit. */
	have: { quantity: number; unit: string };
	/** What this row takes, in the line's unit; null when the units do not convert. */
	take: number | null;
	/** The line's amount after this row and the rows before it on the same line; null as `take`. 0 or less: the line goes. */
	left: number | null;
}

/** The plan for a recipe's lines (`expandedContributionLines` at the scale cooked) against pantry.md. */
export function planPantryUse(
	lines: readonly ContributionLine[],
	pantry: readonly PantryLine[],
	/** The household's gram weights (mapping.json), as for `applyPantry`. */
	overrides: readonly DensityOverride[],
): PantryUseRow[] {
	const byName = new Map<string, PantryLine[]>();
	for (const line of pantry) {
		if (line.parsed.quantity === null || !(line.parsed.quantity > 0)) continue;
		// "arroz 1 kg": the amount cannot be rewritten in place, so the line is left alone.
		if (!canSetPantryAmount(line.text, line.parsed.name)) continue;
		const name = nameOfKey(ingredientKey(line.parsed.name, ""));
		byName.set(name, [...(byName.get(name) ?? []), line]);
	}
	// What each line still holds, in its own unit, after the rows before.
	const holds = new Map<number, number>();
	const rows: PantryUseRow[] = [];
	for (const l of lines) {
		if (l.quantity === null || !(l.quantity > 0)) continue;
		const matches = byName.get(nameOfKey(l.key));
		if (!matches) continue;
		const density = densityOf(nameOfKey(l.key), overrides);
		// The amount still to take, in the ingredient's unit.
		let rest = l.quantity;
		for (const m of matches) {
			if (rest <= 0) break;
			const holds0 = holds.get(m.index) ?? m.parsed.quantity!;
			const row = {
				key: l.key,
				name: l.name,
				need: { quantity: l.quantity, unit: l.unit },
				line: { index: m.index, text: m.text },
				have: { quantity: m.parsed.quantity!, unit: m.parsed.unit },
			};
			const wanted = convertQuantity(rest, l.unit, m.parsed.unit, density);
			if (wanted === null) {
				rows.push({ ...row, take: null, left: null });
				continue;
			}
			if (holds0 <= 0) continue;
			const take = roundQuantity(Math.min(wanted, holds0));
			const left = roundQuantity(holds0 - take);
			holds.set(m.index, left);
			rows.push({ ...row, take, left });
			const taken = convertQuantity(take, m.parsed.unit, l.unit, density) ?? 0;
			// #222: a line that holds the amount, up to rounding, leaves no rest. `take` is
			// rounded, so comparing it with `wanted` passed 0.07 g on to the next line.
			rest = roundQuantity(wanted) <= holds0 ? 0 : rest - taken;
		}
	}
	return rows;
}

/** A line's new amount, in its own unit; 0 or less removes the line. */
export interface PantryAmountEdit {
	line: PantryLineRef;
	left: number;
}

/**
 * The line edits for the rows the user kept: each line once, its amount less
 * what the kept rows take. A row that takes nothing is ignored.
 */
export function pantryUseEdits(rows: readonly PantryUseRow[], kept: (row: PantryUseRow) => boolean): PantryAmountEdit[] {
	const byLine = new Map<number, PantryAmountEdit>();
	for (const row of rows) {
		if (row.take === null || !kept(row)) continue;
		const edit = byLine.get(row.line.index) ?? { line: row.line, left: row.have.quantity };
		edit.left = roundQuantity(edit.left - row.take);
		byLine.set(row.line.index, edit);
	}
	return [...byLine.values()];
}
