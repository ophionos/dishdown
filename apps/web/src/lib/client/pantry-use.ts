/**
 * "Take from the pantry" (#132), the dialog's pure logic: which rows start
 * checked, which rows are sent, and the text of a row's amount change.
 */
import { formatGroceryAmount, type PantryUseRow } from '@dishdown/core';
import type { PantryUsePick } from '#lib/pantry-types.ts';

/** A row starts checked when it takes something; a row whose units do not match never does. */
export function defaultChecked(rows: readonly PantryUseRow[]): boolean[] {
	return rows.map((r) => r.take !== null);
}

/** The picks to send: the checked rows that take something, in row order. */
export function keptPicks(rows: readonly PantryUseRow[], checked: readonly boolean[]): PantryUsePick[] {
	const picks: PantryUsePick[] = [];
	rows.forEach((row, i) => {
		if (checked[i] && row.take !== null) picks.push({ key: row.key, line: row.line });
	});
	return picks;
}

/** "1 kg → 0,7 kg", "1 kg → removed", or just "1 kg" for a row that takes nothing. */
export function amountChange(row: PantryUseRow, locale: string, removedText: string): string {
	const before = formatGroceryAmount(row.have.quantity, row.have.unit, locale);
	if (row.left === null) return before;
	const after = row.left <= 0 ? removedText : formatGroceryAmount(row.left, row.have.unit, locale);
	return `${before} → ${after}`;
}
