/**
 * The import API (DESIGN.md §11 step 6d): `POST /api/import` reads a recipe
 * from a web address or from pasted text and answers it for the New recipe
 * form. Nothing is written until the form is saved.
 */
import type { ExtractedRecipe } from '@dishdown/core';

export type ImportRequest = { kind: 'url'; url: string } | { kind: 'text'; text: string; title: string };

export interface ImportResponse {
	recipe: ExtractedRecipe;
	warning: string | null;
}

/** Larger than the text limit, so the service gives the clearer message. */
const MAX_FIELD = 200_000;

export function parseImportRequest(body: unknown): ImportRequest | string {
	if (typeof body !== 'object' || body === null || Array.isArray(body)) return 'The body must be an object.';
	const b = body as Record<string, unknown>;
	if (b['kind'] === 'url') {
		const url = b['url'];
		if (typeof url !== 'string' || url.length > 4000) return 'The web address is not valid.';
		return { kind: 'url', url };
	}
	if (b['kind'] === 'text') {
		const text = b['text'];
		const title = b['title'] ?? '';
		if (typeof text !== 'string' || text.length > MAX_FIELD) return 'The text is not valid.';
		if (typeof title !== 'string' || title.length > 300 || /[\r\n]/.test(title)) return 'The title is not valid.';
		return { kind: 'text', text, title };
	}
	return 'Unknown import kind.';
}
