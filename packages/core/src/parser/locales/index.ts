// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Registry of recipe locales. English is the base vocabulary every locale falls
 * back to, so it has no entry of its own here.
 */
import type { RecipeLocale } from "./locale-types";
import { PT_PT } from "./pt-pt";

export type { RecipeLocale } from "./locale-types";

export const BASE_LOCALE_ID = "en";

const LOCALES: RecipeLocale[] = [PT_PT];

/** Locale ids to labels, for the settings dropdown. English first. */
export function localeOptions(): Record<string, string> {
	const options: Record<string, string> = { [BASE_LOCALE_ID]: "English" };
	for (const l of LOCALES) options[l.id] = l.label;
	return options;
}

/** Returns null for English or an unknown id, both meaning "base vocabulary only". */
export function getLocale(id: string): RecipeLocale | null {
	return LOCALES.find((l) => l.id === id) ?? null;
}

/** Dishdown (#185): the notes heading word of the English base. */
export const BASE_NOTES_HEADING = "Notes";

/** The notes heading word the app writes in a locale: its own, else the English base. */
export function notesHeadingFor(id: string): string {
	return getLocale(id)?.notesHeading ?? BASE_NOTES_HEADING;
}

/** Every locale's notes heading word, English first. The editor reads all of them. */
export function notesHeadingWords(): string[] {
	const words = [BASE_NOTES_HEADING];
	for (const l of LOCALES) if (l.notesHeading && !words.includes(l.notesHeading)) words.push(l.notesHeading);
	return words;
}

/** Every registered locale, so the contract test can check all of them at once. */
export function allLocales(): readonly RecipeLocale[] {
	return LOCALES;
}
