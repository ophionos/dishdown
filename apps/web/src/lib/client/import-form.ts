/**
 * The New recipe form's text fields, and the mapping from an imported recipe
 * into them and from them into a CreateRequest.
 */
import { convertUsRecipe, groupsToTextarea, textareaToGroups, type ExtractedRecipe } from '@dishdown/core';
import { messagesFor, type Messages } from '#lib/i18n/index.ts';
import { minutesFromText, type CreateRequest } from '#lib/recipe-edit-types.ts';

export interface NewRecipeForm {
	title: string;
	folder: string;
	recipeMd: boolean;
	description: string;
	servings: string;
	prepTime: string;
	cookTime: string;
	totalTime: string;
	ingredients: string;
	steps: string;
	notes: string;
	image: string;
	sourceUrl: string;
	calories: string;
	protein: string;
	fat: string;
	carbs: string;
	/** The tags without `#`, in order. */
	tags: string[];
}

export const NUTRIENTS = ['calories', 'protein', 'fat', 'carbs'] as const;

export function emptyNewRecipeForm(): NewRecipeForm {
	return {
		title: '',
		folder: '',
		recipeMd: true,
		description: '',
		servings: '',
		prepTime: '',
		cookTime: '',
		totalTime: '',
		ingredients: '',
		steps: '',
		notes: '',
		image: '',
		sourceUrl: '',
		calories: '',
		protein: '',
		fat: '',
		carbs: '',
		tags: []
	};
}

/** True when a text field has content. The folder and the format are choices, not content. */
export function hasContent(form: NewRecipeForm): boolean {
	const { folder: _folder, recipeMd: _recipeMd, tags, ...texts } = form;
	return tags.length > 0 || Object.values(texts).some((v) => v.trim() !== '');
}

const numText = (n: number | null): string => (n === null ? '' : String(n));

/** The form after an import. The folder and the format stay as the user set them. */
export function formFromImport(form: NewRecipeForm, imported: ExtractedRecipe): NewRecipeForm {
	// Every import (web address, text, file) passes here: US measures become
	// metric once, so the note holds metric (#37).
	const recipe = convertUsRecipe(imported);
	return {
		...form,
		title: recipe.title,
		description: recipe.description,
		servings: recipe.servings ?? '',
		prepTime: numText(recipe.prepTime),
		cookTime: numText(recipe.cookTime),
		totalTime: numText(recipe.totalTime),
		ingredients: groupsToTextarea(recipe.ingredientGroups),
		steps: groupsToTextarea(recipe.instructionGroups),
		notes: groupsToTextarea(recipe.notesGroups),
		image: recipe.heroImage ?? '',
		sourceUrl: recipe.sourceUrl,
		calories: numText(recipe.calories),
		protein: numText(recipe.protein),
		fat: numText(recipe.fat),
		carbs: numText(recipe.carbs)
	};
}

/** "", or a number of 0 or more ("1,5" is read as 1.5). Undefined when the text is not a number. */
export function nutrientFromText(text: string): number | null | undefined {
	const t = text.trim().replace(',', '.');
	if (t === '') return null;
	const n = Number(t);
	return Number.isFinite(n) && n >= 0 ? n : undefined;
}

/** The request for the form, or an error message for the first bad nutrition value. */
export function createRequestFromForm(form: NewRecipeForm, m: Messages['recipeForm'] = messagesFor('en').recipeForm): CreateRequest | string {
	const nutrition: Record<(typeof NUTRIENTS)[number], number | null> = { calories: null, protein: null, fat: null, carbs: null };
	for (const key of NUTRIENTS) {
		const n = nutrientFromText(form[key]);
		if (n === undefined) return m.nutritionNumber[key];
		nutrition[key] = n;
	}
	for (const key of ['prepTime', 'cookTime', 'totalTime'] as const) {
		if (minutesFromText(form[key]) === undefined) return m.timeErrors[key];
	}
	return {
		title: form.title,
		folder: form.folder,
		recipeMd: form.recipeMd,
		description: form.description,
		servings: form.servings,
		prepTime: form.prepTime,
		cookTime: form.cookTime,
		totalTime: form.totalTime,
		ingredients: textareaToGroups(form.ingredients),
		steps: textareaToGroups(form.steps),
		notes: form.notes,
		image: form.image.trim(),
		sourceUrl: form.sourceUrl.trim(),
		tags: [...form.tags],
		...nutrition
	};
}
