// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Collects the distinct frontmatter fields across the recipes and infers each
 * field's type. Dishdown: takes plain frontmatter objects (the server's index)
 * instead of the Obsidian metadata cache, and returns only the types, which is
 * what the suggester needs.
 */
import type { FieldType } from "./filter-types";
import { inferFieldType } from "./field-type-infer";

/** Frontmatter key -> inferred type, over all observed values. */
export function discoverFieldTypes(frontmatters: Iterable<Record<string, unknown>>): Record<string, FieldType> {
	const values = new Map<string, unknown[]>();
	for (const fm of frontmatters) {
		for (const [key, value] of Object.entries(fm)) {
			if (value === null || value === undefined) continue;
			const list = values.get(key) ?? [];
			// Array values (e.g. allergens: [nuts, dairy]) contribute each element,
			// so type inference sees "nuts" and "dairy" as strings.
			if (Array.isArray(value)) {
				for (const item of value) if (item !== null && item !== undefined) list.push(item);
			} else {
				list.push(value);
			}
			values.set(key, list);
		}
	}
	const types: Record<string, FieldType> = {};
	for (const [key, list] of values) types[key] = inferFieldType(list);
	return types;
}
