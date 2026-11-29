/** True for a plain JSON object: not null and not an array. Safe on the client. */
export function isRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}
