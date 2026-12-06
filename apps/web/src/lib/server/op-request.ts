/**
 * The request ids already applied (migration 6, `op_request`). See
 * `#lib/request-id.ts` for why they exist.
 */
import type { DatabaseSync } from 'node:sqlite';

/** How long an id is kept. A retry comes seconds or minutes later, not days. */
export const REQUEST_KEEP_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Records `id` and answers true, or answers false when the id was applied
 * before: the caller then skips the op and answers with the current state.
 * Without an id it always answers true.
 *
 * Call it first inside the op's transaction. When the op then throws, the
 * rollback removes the id too, so a refused request can be sent again.
 */
export function claimRequest(db: DatabaseSync, id: string | undefined, now: Date = new Date()): boolean {
	if (id === undefined) return true;
	db.prepare('DELETE FROM op_request WHERE at < ?').run(new Date(now.getTime() - REQUEST_KEEP_MS).toISOString());
	const r = db.prepare('INSERT OR IGNORE INTO op_request (id, at) VALUES (?, ?)').run(id, now.toISOString());
	return Number(r.changes) > 0;
}

/**
 * Frees an id that `claimRequest` recorded for a change that then failed
 * outside a transaction: a file write (the pantry add, #136). The request
 * can then be sent again.
 */
export function releaseRequest(db: DatabaseSync, id: string): void {
	db.prepare('DELETE FROM op_request WHERE id = ?').run(id);
}

/** Claim and release bound to one database, for a store that has none of its own. */
export interface RequestClaims {
	claim(id: string): boolean;
	release(id: string): void;
}

export function requestClaims(db: DatabaseSync): RequestClaims {
	return { claim: (id) => claimRequest(db, id), release: (id) => releaseRequest(db, id) };
}
