/**
 * Access tokens in `access_token` (migration 9). See `#lib/access-token-types.ts`
 * for the scopes.
 *
 * Rules that the auth check depends on:
 * - A token is 128 bits from the system's random source.
 * - `verify` finds a token by its SHA-256 and answers it only for its own
 *   scope: a feed token never opens the API, and an API token never opens the feed.
 * - Revoke deletes the row, so the next request with the token is refused.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
	ACCESS_TOKEN,
	MAX_TOKENS_PER_SCOPE,
	type AccessTokenView,
	type CreatedToken,
	type TokenOp,
	type TokenScope
} from '#lib/access-token-types.ts';
import type { ErrorCode, ErrorParams } from '#lib/error-codes.ts';
import { StatementCache, transaction } from './db.ts';

interface TokenRow {
	id: number;
	name: string;
	scope: TokenScope;
	token_hash: string;
	token: string | null;
	can_write: number;
	created_at: string;
	created_by: string | null;
}

/** An operation the store refuses, with a message for the client. */
export class AccessTokenError extends Error {
	override name = 'AccessTokenError';
	constructor(
		readonly code: ErrorCode,
		message: string,
		readonly status: 404 | 409,
		readonly params?: ErrorParams
	) {
		super(message);
	}
}

export function hashToken(token: string): string {
	return createHash('sha256').update(token).digest('hex');
}

function toView(r: TokenRow): AccessTokenView {
	return {
		id: r.id,
		name: r.name,
		scope: r.scope,
		token: r.scope === 'plan:feed' ? r.token : null,
		canWrite: r.scope === 'api' && r.can_write === 1,
		createdAt: r.created_at,
		createdBy: r.created_by
	};
}

export class AccessTokenStore {
	private readonly statements: StatementCache;

	constructor(
		private readonly db: DatabaseSync,
		private readonly now: () => Date = () => new Date()
	) {
		this.statements = new StatementCache(db);
	}

	/** The tokens of one scope, oldest first. */
	all(scope: TokenScope): AccessTokenView[] {
		return (
			this.statements.prepare('SELECT * FROM access_token WHERE scope = ? ORDER BY id').all(scope) as unknown as TokenRow[]
		).map(toView);
	}

	/** Applies one operation. `create` answers the new token; `revoke` answers null. */
	apply(op: TokenOp, userId: string | null): CreatedToken | null {
		if (op.op === 'revoke') {
			const r = this.statements.prepare('DELETE FROM access_token WHERE id = ?').run(op.id);
			if (Number(r.changes) === 0) throw new AccessTokenError('tokenGone', 'This token does not exist any more.', 404);
			return null;
		}
		return transaction(this.db, () => {
			const count = (this.statements.prepare('SELECT COUNT(*) AS n FROM access_token WHERE scope = ?').get(op.scope) as { n: number }).n;
			if (count >= MAX_TOKENS_PER_SCOPE) {
				throw new AccessTokenError('tooManyTokens', `There can be at most ${MAX_TOKENS_PER_SCOPE} tokens of this kind.`, 409, {
					max: MAX_TOKENS_PER_SCOPE
				});
			}
			const token = randomBytes(16).toString('base64url');
			const row = this.statements
				.prepare(
					`INSERT INTO access_token (name, scope, token_hash, token, can_write, created_at, created_by)
					 VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *`
				)
				.get(
					op.name,
					op.scope,
					hashToken(token),
					op.scope === 'plan:feed' ? token : null,
					op.scope === 'api' && op.canWrite !== false ? 1 : 0,
					this.now().toISOString(),
					userId
				) as unknown as TokenRow;
			return { view: toView(row), token };
		});
	}

	/** The token's view when it exists and has this scope, else null. */
	verify(token: string, scope: TokenScope): AccessTokenView | null {
		if (!ACCESS_TOKEN.test(token)) return null;
		const row = this.statements.prepare('SELECT * FROM access_token WHERE token_hash = ?').get(hashToken(token)) as TokenRow | undefined;
		return row && row.scope === scope ? toView(row) : null;
	}
}
