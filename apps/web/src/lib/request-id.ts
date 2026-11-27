/**
 * Request ids for the operations that are not idempotent: a list `add`, a plan
 * `addEntry` or `addMealType`. The client makes one id per user action and sends
 * it again when it retries that action. A request can time out on the client
 * after the server applied it; without the id, the retry added the item twice
 * and doubled its amount. Shared by the server and the client; no imports.
 */
export const REQUEST_ID = /^[A-Za-z0-9_-]{16,64}$/;

/** The optional `requestId` of an op: the id, undefined when absent, or false when malformed. */
export function parseRequestId(value: unknown): string | undefined | false {
	if (value === undefined || value === null) return undefined;
	return typeof value === 'string' && REQUEST_ID.test(value) ? value : false;
}

export const REQUEST_ID_MESSAGE = '"requestId" must be 16 to 64 letters, digits, "-" or "_".';
