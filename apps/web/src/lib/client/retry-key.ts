/**
 * One request id per user action, kept for its retries (see
 * `#lib/request-id.ts`). The id stays while the same action is sent again and
 * changes when the action changes: a retry of "leite" must not carry the id
 * of a "leite magro" that the server applied, or the server would skip it.
 */
export interface RetryKey {
	/** The id for this action: the same as the last call for an equal `action`, unless `settle` ran. */
	idFor(action: string): string;
	/** The action got an answer (accepted or refused): the next one gets a new id. */
	settle(): void;
}

/** 128 random bits as 32 hex digits. `getRandomValues` also works without HTTPS, unlike `randomUUID`. */
export function newRequestId(): string {
	const bytes = new Uint8Array(16);
	crypto.getRandomValues(bytes);
	return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function retryKey(make: () => string = newRequestId): RetryKey {
	let current: { action: string; id: string } | null = null;
	return {
		idFor(action) {
			if (current === null || current.action !== action) current = { action, id: make() };
			return current.id;
		},
		settle() {
			current = null;
		}
	};
}
