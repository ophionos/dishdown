/**
 * The import API: `POST /api/import` reads a recipe
 * from a web address or from pasted text and answers it for the New recipe
 * form. Nothing is written until the form is saved.
 */
import type { ExtractedRecipe } from '@dishdown/core';
import type { ErrorBody } from './error-codes.ts';

/**
 * `ai: true` on a text, and a `photo`, are read by the configured AI endpoint
 * (#43); the server refuses them when AI import is off. `image` is a
 * `data:image/(jpeg|png|webp);base64,...` URI, resized in the browser.
 */
export type ImportRequest =
	| { kind: 'url'; url: string }
	| { kind: 'text'; text: string; title: string; ai?: true }
	| { kind: 'photo'; image: string };

/**
 * The largest photo for AI import, decoded. Base64 in JSON grows it by 4/3, so
 * the request stays under adapter-node's 512 KB BODY_SIZE_LIMIT. The page
 * resizes to a little less (`AI_PHOTO_RESIZE_LIMIT`).
 */
export const MAX_AI_IMAGE_BYTES = 368 * 1024;
export const AI_PHOTO_RESIZE_LIMIT = 360 * 1024;

const PHOTO_URI = /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/]*={0,2})$/;

/** The decoded size of a photo data URI, or null when it is not a JPEG, PNG or WebP in base64. */
function photoBytes(image: string): number | null {
	const data = PHOTO_URI.exec(image)?.[1];
	if (!data || data.length % 4 !== 0) return null;
	const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
	return (data.length / 4) * 3 - padding;
}

/**
 * Something to check in the form before saving: an English `message` and a
 * code for the page's text (`lib/client/error-text.ts`), like an error body.
 */
export type ImportWarning = Required<Pick<ErrorBody, 'message' | 'code'>> & Pick<ErrorBody, 'params'>;

export interface ImportResponse {
	recipe: ExtractedRecipe;
	warning: ImportWarning | null;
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
		const ai = b['ai'] ?? false;
		if (typeof ai !== 'boolean') return 'The AI choice is not valid.';
		return ai ? { kind: 'text', text, title, ai } : { kind: 'text', text, title };
	}
	if (b['kind'] === 'photo') {
		const image = b['image'];
		// The length check first: the pattern never runs on a huge string.
		if (typeof image !== 'string' || image.length > MAX_FIELD * 4) return 'The photo is not valid.';
		const bytes = photoBytes(image);
		if (bytes === null) return 'The photo is not valid.';
		if (bytes > MAX_AI_IMAGE_BYTES) return 'The photo is too large.';
		return { kind: 'photo', image };
	}
	return 'Unknown import kind.';
}
