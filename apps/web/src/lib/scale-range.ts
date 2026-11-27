/**
 * The one range of the reader's scale, shared by the server and the client:
 * the recipe page clamps to it, the plan and the list accept only values in it.
 * No imports, so the server never pulls in client code.
 */
export const MIN_SCALE = 0.1;
export const MAX_SCALE = 20;

/** The message for a scale outside the range. */
export const SCALE_RANGE_MESSAGE = `"scale" must be a number from ${MIN_SCALE} to ${MAX_SCALE}.`;

/** True for a finite number from MIN_SCALE to MAX_SCALE. */
export function isScaleInRange(value: unknown): value is number {
	return typeof value === 'number' && Number.isFinite(value) && value >= MIN_SCALE && value <= MAX_SCALE;
}
