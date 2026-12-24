/**
 * Error codes. The server never
 * translates: an error a household user can see carries a stable `code` (and
 * `params` for the values in it) next to its English `message`. The page turns
 * the code into text in its own language (`lib/client/error-text.ts`, the
 * `errors` group of the messages). `message` stays English for logs, curl and
 * old clients. Shared by the server, the client and `app.d.ts`; no imports.
 *
 * A new code: add it to ERROR_CODES, then a text for it in every
 * `messages/*-errors.ts` file (a missing one is a type error).
 */
export const ERROR_CODES = [
	// A request that only a broken or outdated page sends (the `parse*` checks).
	'badRequest',
	// Recipes, the editor, rename and New recipe.
	'recipeNotFound',
	'conflict',
	'nameTaken',
	'nameTakenOthersSaved',
	'readBack',
	'badFileName',
	'frontmatterFields',
	'frontmatterInvalid',
	'noteNotChanged',
	// A warning of a note that was read, not changed (`recipe.warnings`).
	'frontmatterUnreadable',
	// Photo and image uploads (`what`: 'photo' or 'image').
	'uploadEmpty',
	'uploadTooLarge',
	'uploadType',
	'uploadMissing',
	// Cook history.
	'historyEntryGone',
	// Meal plan.
	'mealGone',
	'mealTypeUnknown',
	'mealTypeInUse',
	'planRecipeMissing',
	// Shopping list.
	'itemNameMissing',
	'undoExpired',
	// pantry.md (#33): the line is in a code block, or the note ends in one.
	'pantryFenced',
	// An undo of "Take from the pantry" (#132) after pantry.md changed.
	'pantryUndoChanged',
	// aisles.md (#137): the line is in a code block, or the note ends in one.
	'aislesFenced',
	// A shop move (#138) names a shop that aisles.md does not have.
	'unknownShop',
	// Suggester modes.
	'modeUnknown',
	'builtInModeDelete',
	'notBuiltInMode',
	// Share links.
	'tooManyShares',
	'shareGone',
	// Access tokens (the calendar feed, the API).
	'tooManyTokens',
	'tokenGone',
	// The read-only role (#139): a change other than a check-off.
	'readOnlyUser',
	// The trash (#129).
	'trashEntryGone',
	'trashNotErased',
	'trashNotRestored',
	// Nutrition estimates (#44). `source` is a table id, `id` a food id of that table.
	'nutritionSourceUnknown',
	'nutritionFoodUnknown',
	'nutritionMappingInvalid',
	// Import from a web address or text.
	'importUrlMissing',
	'importTextMissing',
	'importTextTooLong',
	'importInstagram',
	'importNotWebPage',
	'importNoMeta',
	'importNoRecipe',
	'importTooComplex',
	'fetchNotUrl',
	'fetchHttpOnly',
	'fetchNotPublic',
	'fetchRedirects',
	'fetchStatus',
	'fetchTooLarge',
	'fetchTimeout',
	'fetchFailed',
	// AI import (#43). `host` is the configured endpoint's host; never the key.
	'aiOff',
	'aiUnavailable',
	'aiTimeout',
	'aiInvalid',
	// Import warnings (the `warning` of an ImportResponse, not an error).
	'importEmpty',
	'importTiktokShort',
	'importTextFallback',
	'aiCheck',
	// A feature the household turned off in Settings (#124).
	'featureOff',
	// Made on the client or by the service worker.
	'offline',
	'noAnswer',
	'refused',
	'cannotResize',
	'photoTooLarge'
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

/** The values in a coded text, by name (`{ status: 413 }`, `{ what: 'photo' }`). */
export type ErrorParams = Record<string, string | number>;

/** The JSON body of an error answer, and of an import warning. */
export interface ErrorBody {
	message: string;
	code?: ErrorCode;
	params?: ErrorParams;
}

/** A text with a code: the English `message` is for logs, the page shows the text of `code`. */
export interface CodedMessage {
	message: string;
	code: ErrorCode;
	params?: ErrorParams;
}

export function isErrorCode(value: unknown): value is ErrorCode {
	return typeof value === 'string' && (ERROR_CODES as readonly string[]).includes(value);
}

/**
 * An error with a code, for code that runs on both sides or only in the
 * browser (`photo-resize.ts`). The server's stores have their own classes,
 * each with a `code` and `params` too.
 */
export class CodedError extends Error {
	constructor(
		readonly code: ErrorCode,
		message: string,
		readonly params?: ErrorParams
	) {
		super(message);
	}
}

/**
 * The code and params of a store error, for the third argument of SvelteKit's
 * `error(status, message, properties)`. Leaves out `params` when there are none.
 */
export function errorProps(e: { code: ErrorCode; params?: ErrorParams | undefined }): { code: ErrorCode; params?: ErrorParams } {
	return e.params ? { code: e.code, params: e.params } : { code: e.code };
}

/** The properties of every refusal of a request's shape (`parse*` checks, a body that is not JSON). */
export const BAD_REQUEST: { code: ErrorCode } = { code: 'badRequest' };

/**
 * Reads `{ message, code?, params? }` from a JSON value (an error body, an
 * import warning). An unknown code (a newer server) and params that are not
 * strings or numbers are dropped. Null when there is no string message.
 */
export function parseErrorBody(value: unknown): ErrorBody | null {
	if (typeof value !== 'object' || value === null) return null;
	const v = value as Record<string, unknown>;
	if (typeof v['message'] !== 'string') return null;
	const body: ErrorBody = { message: v['message'] };
	if (isErrorCode(v['code'])) body.code = v['code'];
	const params = v['params'];
	if (typeof params === 'object' && params !== null && !Array.isArray(params)) {
		const kept: ErrorParams = {};
		for (const [k, p] of Object.entries(params)) if (typeof p === 'string' || typeof p === 'number') kept[k] = p;
		body.params = kept;
	}
	return body;
}
