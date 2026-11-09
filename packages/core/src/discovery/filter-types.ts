// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Filter expression shapes for the generic recipe filtering engine.
 * Tags are encoded as pseudo-fields with a "#" prefix (e.g. "#vegetarian").
 */

// Dishdown: FieldFilter is defined here. In the plugin it lives in
// suggester/strategy-types.ts, which comes over with the suggester
// (DESIGN.md §11 step 6); move it there then if the suggester needs it.
export interface FieldFilter {
	field: string;    // frontmatter key, or "#tagname" for tag pseudo-fields
	operator: string; // one of the operator ids from OPERATORS below
	value: unknown;   // shape depends on operator
}

/** Inferred data type for a discovered frontmatter field. */
export type FieldType = "number" | "date" | "boolean" | "string";

/** Tags form their own pseudo-type separate from the four inferred types. */
export type FilterableType = FieldType | "tag";

/** Valid operators for each filterable type, with display labels. */
export const OPERATORS: Record<FilterableType, readonly { id: string; label: string }[]> = {
	number: [
		{ id: "eq", label: "equals" },
		{ id: "gt", label: "greater than" },
		{ id: "lt", label: "less than" },
		{ id: "between", label: "between" },
	],
	date: [
		{ id: "eq", label: "is on" },
		{ id: "before", label: "before" },
		{ id: "after", label: "after" },
		{ id: "within-last", label: "within last N days" },
		{ id: "not-within-last", label: "not within last N days" },
		{ id: "between", label: "between" },
	],
	boolean: [
		{ id: "is-true", label: "is true" },
		{ id: "is-false", label: "is false" },
	],
	string: [
		{ id: "eq", label: "equals" },
		{ id: "contains", label: "contains" },
		{ id: "one-of", label: "is one of" },
	],
	tag: [
		{ id: "has", label: "has tag" },
		{ id: "not-has", label: "doesn't have tag" },
	],
};

/** All filters are ANDed: a recipe must pass every filter. */
export type FilterSet = FieldFilter[];
