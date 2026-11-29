// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Reads a recipe note into the shape the edit form works on: per-section
 * groups plus eligibility, original list style and a raw-text snapshot (for
 * conflict detection at save), and raw frontmatter values as strings.
 * Works from the RAW body (frontmatter stripped only), never the cleaned body
 * the view renders, because line positions must match the file on disk.
 *
 * Dishdown: RecipeMD sections are editable too (see section-locate.ts).
 */
import type { ImportedGroup } from "../importer/recipe-extract-types";
import type { RecipeBoxSettings } from "../settings/settings-types";
import { splitFrontmatter } from "../parser/recipe-frontmatter-strip";
import { findValue } from "../parser/frontmatter-lookup";
import { frontmatterTags } from "../frontmatter";
import { getRecipeMetaAliases } from "../parser/recipe-meta-aliases";
import { resolveHeroImageValue } from "../parser/resolve-hero-image";
import { NUTRITION_FIELDS, fmNutrient, type NutritionKey } from "../parser/nutrition-fields";
import { HEADING_RE, locateSections, sectionText, type SectionHeadings, type SectionSpan } from "./section-locate";
import { isListItem, isSectionEligible } from "./section-eligibility";
import { DEFAULT_STYLE, stripMarker, type SectionStyle } from "./section-render";

export type SectionStatus = "eligible" | "ineligible" | "missing";

export interface LoadedSection {
	status: SectionStatus;
	groups: ImportedGroup[];
	style: SectionStyle;
	/** Exact section text at load; null when the section did not exist. */
	snapshot: string | null;
}

export interface LoadedNotes {
	present: boolean;
	/** Section content below the heading, verbatim, outer blank lines trimmed. */
	text: string;
	snapshot: string | null;
}

export interface EditableRecipe {
	format: "heading" | "recipemd" | "none";
	ingredients: LoadedSection;
	steps: LoadedSection;
	notes: LoadedNotes;
	image: { value: string; /** False when the hero image comes from a body embed. */ editable: boolean };
	prepTime: string;
	cookTime: string;
	totalTime: string;
	servings: string;
	/** Raw stored values keyed by settingsKey (e.g. "caloriesProperty"). */
	nutrition: Record<NutritionKey, string>;
	/** Dishdown (#45): the tags of `tags` and `tag`, without `#`, as the recipe page shows them. */
	tags: string[];
}

const ORDERED_RE = /^\d+\.\s/;
const BULLET_RE = /^([-*+])\s/;

export function sectionHeadings(settings: RecipeBoxSettings): SectionHeadings {
	return { ingredients: settings.ingredientsHeading, steps: settings.instructionsHeading, notes: settings.notesHeading };
}

/** The LF body lines of a note, as both the loader and the save see them. */
export function bodyLines(raw: string): string[] {
	return splitFrontmatter(raw.replace(/\r\n/g, "\n")).body.split("\n");
}

function rawString(fm: Record<string, unknown>, keys: string[]): string {
	const v = findValue(fm, keys);
	if (typeof v === "string") return v;
	if (typeof v === "number" && isFinite(v)) return String(v);
	return "";
}

// A section created from scratch takes the plugin's own conventions: steps
// numbered, ingredients bulleted.
function missingSection(ordered: boolean): LoadedSection {
	return { status: "missing", groups: [], style: { ...DEFAULT_STYLE, ordered }, snapshot: null };
}

function parseGroups(lines: string[], span: SectionSpan): ImportedGroup[] {
	const groups: ImportedGroup[] = [];
	let current: ImportedGroup = { name: null, items: [] };
	for (let i = span.start; i < span.end; i++) {
		const heading = lines[i]!.match(HEADING_RE);
		if (heading) {
			if (current.name !== null || current.items.length > 0) groups.push(current);
			current = { name: heading[2]!.trim(), items: [], headingLevel: heading[1]!.length };
		} else if (isListItem(lines[i]!)) {
			current.items.push(stripMarker(lines[i]!));
		}
	}
	if (current.name !== null || current.items.length > 0) groups.push(current);
	return groups;
}

function detectStyle(lines: string[], span: SectionSpan, orderedByDefault: boolean): SectionStyle {
	let bullet = "-";
	let bulletSeen = false;
	let ordered = false;
	let any = false;
	for (let i = span.start; i < span.end; i++) {
		if (ORDERED_RE.test(lines[i]!)) ordered = true;
		const b = lines[i]!.match(BULLET_RE);
		if (b && !bulletSeen) {
			bullet = b[1]!;
			bulletSeen = true;
		}
		if (ORDERED_RE.test(lines[i]!) || b) any = true;
	}
	// Dishdown: an empty section keeps the default style of its kind.
	return { bullet, ordered: any ? ordered : orderedByDefault };
}

function loadListSection(lines: string[], span: SectionSpan | null, orderedByDefault: boolean): LoadedSection {
	if (!span) return missingSection(orderedByDefault);
	const eligible = isSectionEligible(lines, span);
	return {
		status: eligible ? "eligible" : "ineligible",
		groups: eligible ? parseGroups(lines, span) : [],
		style: detectStyle(lines, span, orderedByDefault),
		snapshot: sectionText(lines, span),
	};
}

function loadNotes(lines: string[], span: SectionSpan | null): LoadedNotes {
	if (!span) return { present: false, text: "", snapshot: null };
	const content = lines.slice(span.start, span.end);
	while (content.length > 0 && content[0]!.trim() === "") content.shift();
	while (content.length > 0 && content[content.length - 1]!.trim() === "") content.pop();
	return { present: true, text: content.join("\n"), snapshot: sectionText(lines, span) };
}

export function loadRecipeForEdit(raw: string, frontmatter: Record<string, unknown>, settings: RecipeBoxSettings): EditableRecipe {
	const lines = bodyLines(raw);
	const aliases = getRecipeMetaAliases(settings);
	const sections = locateSections(lines, sectionHeadings(settings));

	const fmImage = findValue(frontmatter, aliases.image);
	const hasFmImage = typeof fmImage === "string" && fmImage.trim() !== "";
	const resolved = resolveHeroImageValue(frontmatter, lines.join("\n"), settings);
	const image = hasFmImage
		? { value: fmImage.trim(), editable: true }
		: // A body embed is the hero image: writing a frontmatter image too would
			// leave two competing sources, so the field is read-only in that case.
			{ value: resolved ?? "", editable: resolved === null };

	const nutrition = {} as Record<NutritionKey, string>;
	for (const field of NUTRITION_FIELDS) {
		const configuredKey = settings[field.settingsKey];
		const lookupKeys = [configuredKey, ...field.aliases.filter((a) => a !== configuredKey)];
		const value = fmNutrient(frontmatter, lookupKeys);
		nutrition[field.settingsKey] = value === null ? "" : String(value);
	}

	return {
		format: sections.format,
		ingredients: loadListSection(lines, sections.ingredients, false),
		steps: loadListSection(lines, sections.steps, true),
		notes: loadNotes(lines, sections.notes),
		image,
		prepTime: rawString(frontmatter, aliases.prepTime),
		cookTime: rawString(frontmatter, aliases.cookTime),
		totalTime: rawString(frontmatter, aliases.totalTime),
		servings: rawString(frontmatter, aliases.servings),
		nutrition,
		tags: frontmatterTags(frontmatter),
	};
}
