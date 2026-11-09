// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Renders the shopping list as text to copy into a message or a note: plain
 * lines, a Markdown checklist, or a checklist grouped by category.
 *
 * Dishdown changes:
 * - One file for the plugin's export-format.ts, export-render-line.ts and
 *   export-render.ts.
 * - A required locale: decimals use its separator ("1,5 kg") and names sort
 *   with its collation.
 * - Names get a capital first letter only ("Grão de bico"); the plugin
 *   title-cased every word.
 * - "grouped" keeps the order of the items, which consolidateGrocery already
 *   sorts by the locale's category order. A blank category falls back to the
 *   locale's "Other" name.
 */
import type { GroceryItem } from "../types";
import { categoryTable } from "./category-match";
import { capitalizeFirst, formatGroceryAmount } from "./grocery-list";

export type ExportFormat = "plain" | "checklist" | "grouped";

export interface RenderOptions {
	locale: string;
	includeChecked: boolean;
}

export function renderLine(item: GroceryItem, format: ExportFormat, options: RenderOptions): string {
	const amount = formatGroceryAmount(item.quantity, item.unit, options.locale);
	const text = `${capitalizeFirst(item.name)}${amount ? ` (${amount})` : ""}`;
	if (format === "plain") return text;
	const checkbox = item.checked && options.includeChecked ? "- [x] " : "- [ ] ";
	return `${checkbox}${text}`;
}

export function exportGroceryList(items: readonly GroceryItem[], format: ExportFormat, options: RenderOptions): string {
	const filtered = options.includeChecked ? items : items.filter((i) => !i.checked);
	if (filtered.length === 0) return "";

	if (format === "grouped") {
		const other = categoryTable(options.locale).other;
		const groups = new Map<string, GroceryItem[]>();
		for (const item of filtered) {
			const cat = item.category || other;
			const list = groups.get(cat);
			if (list) list.push(item);
			else groups.set(cat, [item]);
		}
		const lines: string[] = [];
		for (const [cat, catItems] of groups) {
			lines.push(`## ${cat}`);
			for (const item of catItems) lines.push(renderLine(item, format, options));
			lines.push("");
		}
		return lines.join("\n").trimEnd();
	}

	let cmp: Intl.Collator;
	try {
		cmp = new Intl.Collator(options.locale, { sensitivity: "base" });
	} catch {
		cmp = new Intl.Collator(undefined, { sensitivity: "base" });
	}
	const sorted = [...filtered].sort((a, b) => cmp.compare(a.name, b.name));
	return sorted.map((item) => renderLine(item, format, options)).join("\n");
}
