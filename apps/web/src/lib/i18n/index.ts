/**
 * The UI text of every language (DESIGN.md §11 step 7b). See `messages/en.ts`
 * for how to add text, and `use.svelte.ts` for how a component reads it.
 */
import en, { type Messages } from './messages/en.ts';
import ptPT from './messages/pt-PT.ts';
import type { Language } from './languages.ts';

export type { Messages };

export const MESSAGES: Record<Language, Messages> = {
	en,
	'pt-PT': ptPT
};

export function messagesFor(lang: Language): Messages {
	return MESSAGES[lang];
}
