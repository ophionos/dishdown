/**
 * The text of an error in the page's language (DESIGN.md §11 step 7b, phase
 * C). Takes anything a catch or a response gives: a ListRequestError, a
 * CodedError, an error body `{ message, code?, params? }`, a plain Error or a
 * string. A known code gives the text of `messages.errors[code]`; else the
 * (English) message; else a generic text. The language is a parameter, so
 * this stays pure: a component passes `currentLanguage()`.
 */
import { isErrorCode, type ErrorParams } from '#lib/error-codes.ts';
import { messagesFor, type Messages } from '#lib/i18n/index.ts';
import type { Language } from '#lib/i18n/languages.ts';

export function errorText(lang: Language, error: unknown): string {
	return errorTextIn(messagesFor(lang), error);
}

/** The same, with the message set already chosen (code that takes `Messages`, such as `file-import.ts`). */
export function errorTextIn(messages: Messages, error: unknown): string {
	if (typeof error === 'string') return error || messages.error.failed;
	if (typeof error !== 'object' || error === null) return messages.error.failed;
	const e = error as { message?: unknown; code?: unknown; params?: unknown };
	const message = typeof e.message === 'string' ? e.message : '';
	if (isErrorCode(e.code)) {
		const text = messages.errors[e.code] as string | ((p: ErrorParams) => string);
		if (typeof text === 'string') return text;
		const params = typeof e.params === 'object' && e.params !== null ? (e.params as ErrorParams) : null;
		// A code whose text needs values, sent without them: the message has them.
		if (params) return text(params);
	}
	return message || messages.error.failed;
}
