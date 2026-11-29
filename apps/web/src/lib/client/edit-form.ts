/**
 * The edit form's logic, kept apart from the page so it
 * can be tested. A section is edited as one textarea: one item per line, and
 * "## Name" lines for groups. The save sends only the sections and fields that
 * changed, so an untouched section keeps its bytes on disk.
 */
import {
	DEFAULT_STYLE,
	groupsEqual,
	groupsToTextarea,
	normaliseTag,
	textareaToGroups,
	type EditableRecipe,
	type FieldEdits,
	type ImportedGroup,
	type LoadedSection,
	type SectionEdit
} from '@dishdown/core';
import type { EditOp } from '#lib/recipe-edit-types.ts';

export const FIELD_KEYS = ['prepTime', 'cookTime', 'totalTime', 'servings', 'image'] as const;
export const NUTRITION_KEYS = ['caloriesProperty', 'proteinProperty', 'fatProperty', 'carbsProperty'] as const;

export interface EditFormState {
	ingredients: string;
	steps: string;
	notes: string;
	fields: Record<(typeof FIELD_KEYS)[number], string>;
	nutrition: Record<(typeof NUTRITION_KEYS)[number], string>;
	/** The tags without `#`, in order. */
	tags: string[];
	/** The new title when the rename box is checked, else null. */
	renameTo: string | null;
}

export function initialForm(edit: EditableRecipe): EditFormState {
	return {
		ingredients: groupsToTextarea(edit.ingredients.groups),
		steps: groupsToTextarea(edit.steps.groups),
		notes: edit.notes.text,
		fields: {
			prepTime: edit.prepTime,
			cookTime: edit.cookTime,
			totalTime: edit.totalTime,
			servings: edit.servings,
			image: edit.image.value
		},
		nutrition: { ...edit.nutrition },
		tags: [...edit.tags],
		renameTo: null
	};
}

/**
 * The textarea's groups. A group keeps the heading level it had in the note
 * (found by name), so "### Massa" under "## Ingredients" stays "###".
 */
export function textToGroups(text: string, original: ImportedGroup[]): ImportedGroup[] {
	const levels = new Map<string, number>();
	for (const g of original) if (g.name !== null && g.headingLevel !== undefined) levels.set(g.name, g.headingLevel);
	return textareaToGroups(text.replace(/\r\n?/g, '\n')).map((g) => {
		const level = g.name === null ? undefined : levels.get(g.name);
		return level === undefined ? g : { ...g, headingLevel: level };
	});
}

function listEdit(kind: 'ingredients' | 'steps', section: LoadedSection, text: string): SectionEdit | null {
	if (section.status === 'ineligible') return null;
	const groups = textToGroups(text, section.groups);
	if (groupsEqual(groups, section.groups)) return null;
	return { kind, snapshot: section.snapshot, style: section.style, groups };
}

function trimBlankLines(text: string): string {
	return text.replace(/\r\n?/g, '\n').replace(/^\s*\n|\n\s*$/g, '').replace(/\s+$/, '');
}

function notesEdit(edit: EditableRecipe, text: string): SectionEdit | null {
	const now = trimBlankLines(text);
	if (now === trimBlankLines(edit.notes.text)) return null;
	// A new, empty Notes section would only add a heading.
	if (!edit.notes.present && now === '') return null;
	return { kind: 'notes', snapshot: edit.notes.snapshot, style: DEFAULT_STYLE, notesText: now };
}

/** The same tags in the same order (compared as normalised text): a reorder is a change. */
function sameTags(a: readonly string[], b: readonly string[]): boolean {
	return a.length === b.length && a.every((tag, i) => (normaliseTag(tag) ?? tag) === (normaliseTag(b[i]!) ?? b[i]));
}

/** The save to send, or null when nothing changed. */
export function buildSaveOp(edit: EditableRecipe, form: EditFormState): Extract<EditOp, { op: 'save' }> | null {
	const sections = [
		listEdit('ingredients', edit.ingredients, form.ingredients),
		listEdit('steps', edit.steps, form.steps),
		notesEdit(edit, form.notes)
	].filter((s): s is SectionEdit => s !== null);

	const start = initialForm(edit);
	const fields: FieldEdits = {};
	for (const key of FIELD_KEYS) {
		if (key === 'image' && !edit.image.editable) continue;
		if (form.fields[key].trim() !== start.fields[key].trim()) fields[key] = form.fields[key].trim();
	}
	const nutrition: Record<string, string> = {};
	for (const key of NUTRITION_KEYS) {
		if (form.nutrition[key].trim() !== start.nutrition[key].trim()) nutrition[key] = form.nutrition[key].trim();
	}
	if (Object.keys(nutrition).length > 0) fields.nutrition = nutrition;
	if (!sameTags(form.tags, start.tags)) fields.tags = form.tags.map((tag) => normaliseTag(tag) ?? tag);

	const renameTo = form.renameTo?.trim() || null;
	if (sections.length === 0 && Object.keys(fields).length === 0 && renameTo === null) return null;
	return { op: 'save', sections, fields, renameTo };
}

/** A nutrition value the server accepts: empty or a number. */
export function isNumberText(text: string): boolean {
	const t = text.trim();
	return t === '' || Number.isFinite(Number(t));
}
