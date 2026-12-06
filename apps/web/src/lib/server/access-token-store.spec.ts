import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
	ACCESS_TOKEN,
	MAX_TOKENS_PER_SCOPE,
	feedPath,
	feedToken,
	isFeedPath,
	parseTokenOp
} from '#lib/access-token-types.ts';
import { startApp, type AppState } from './app-state.ts';
import { AccessTokenError, AccessTokenStore, hashToken } from './access-token-store.ts';
import { migrate, openDatabase, SCHEMA_VERSION } from './db.ts';
import { capturingLogger, EXAMPLES_DATA_DIR } from './test-helpers.ts';

let app: AppState;

beforeEach(async () => {
	app = await startApp({
		env: { DISHDOWN_DATA_DIR: EXAMPLES_DATA_DIR, DISHDOWN_LOCALE: 'pt-PT' },
		watch: false,
		log: capturingLogger(),
		database: ':memory:',
		now: () => new Date('2026-11-29T10:00:00.000Z')
	});
});

afterEach(() => app.close());

function create(scope: 'plan:feed' | 'api', name = 'Phone') {
	return app.tokens.apply({ op: 'create', name, scope }, 'ana')!;
}

describe('AccessTokenStore', () => {
	it('creates a 128-bit token and lists a feed token with its token', () => {
		const created = create('plan:feed');
		expect(created.token).toMatch(ACCESS_TOKEN);
		expect(created.view).toEqual({
			id: created.view.id,
			name: 'Phone',
			scope: 'plan:feed',
			token: created.token,
			canWrite: false,
			createdAt: '2026-11-29T10:00:00.000Z',
			createdBy: 'ana'
		});
		expect(app.tokens.all('plan:feed')).toEqual([created.view]);
		expect(app.tokens.all('api')).toEqual([]);
	});

	it('keeps only the hash of an api token, and never lists the token', () => {
		const db = openDatabase(':memory:');
		try {
			const store = new AccessTokenStore(db);
			const created = store.apply({ op: 'create', name: 'Home Assistant', scope: 'api' }, null)!;
			expect(created.view.token).toBeNull();
			expect(store.all('api')[0]!.token).toBeNull();
			const rows = db.prepare('SELECT token, token_hash FROM access_token').all() as { token: string | null; token_hash: string }[];
			expect(rows).toEqual([{ token: null, token_hash: hashToken(created.token) }]);
		} finally {
			db.close();
		}
	});

	it('gives an api token read or read-and-write access; a feed token only reads (#125)', () => {
		expect(create('api').view.canWrite).toBe(true);
		const read = app.tokens.apply({ op: 'create', name: 'Reader', scope: 'api', canWrite: false }, 'ana')!;
		expect(read.view.canWrite).toBe(false);
		expect(app.tokens.verify(read.token, 'api')?.canWrite).toBe(false);
		expect(app.tokens.apply({ op: 'create', name: 'Cal', scope: 'plan:feed', canWrite: true }, 'ana')!.view.canWrite).toBe(false);
		expect(app.tokens.all('api').map((t) => t.canWrite)).toEqual([true, false]);
	});

	it('keeps an api token from before #125 as read and write', () => {
		const db = openDatabase(':memory:');
		try {
			migrate(db, SCHEMA_VERSION - 1);
			db.prepare(
				`INSERT INTO access_token (name, scope, token_hash, token, created_at, created_by) VALUES ('Old', 'api', 'h', NULL, '2026-11-01', NULL)`
			).run();
			migrate(db);
			expect(new AccessTokenStore(db).all('api').map((t) => [t.name, t.canWrite])).toEqual([['Old', true]]);
		} finally {
			db.close();
		}
	});

	it('verifies a token only for its own scope', () => {
		const feed = create('plan:feed');
		const api = create('api');
		expect(app.tokens.verify(feed.token, 'plan:feed')?.id).toBe(feed.view.id);
		expect(app.tokens.verify(feed.token, 'api')).toBeNull();
		expect(app.tokens.verify(api.token, 'api')?.id).toBe(api.view.id);
		expect(app.tokens.verify(api.token, 'plan:feed')).toBeNull();
		expect(app.tokens.verify('x'.repeat(22), 'plan:feed')).toBeNull();
		expect(app.tokens.verify('short', 'plan:feed')).toBeNull();
	});

	it('revokes: the token stops at once, and a second revoke is tokenGone', () => {
		const feed = create('plan:feed');
		expect(app.tokens.apply({ op: 'revoke', id: feed.view.id }, null)).toBeNull();
		expect(app.tokens.verify(feed.token, 'plan:feed')).toBeNull();
		expect(() => app.tokens.apply({ op: 'revoke', id: feed.view.id }, null)).toThrow(AccessTokenError);
	});

	it(`refuses more than ${MAX_TOKENS_PER_SCOPE} tokens of one scope`, () => {
		for (let i = 0; i < MAX_TOKENS_PER_SCOPE; i++) create('plan:feed', `n${i}`);
		try {
			create('plan:feed');
			expect.unreachable();
		} catch (e) {
			expect(e).toBeInstanceOf(AccessTokenError);
			expect((e as AccessTokenError).code).toBe('tooManyTokens');
		}
		expect(create('api').token).toMatch(ACCESS_TOKEN);
	});
});

describe('feed paths', () => {
	it('reads the token of a feed address only', () => {
		const token = 'AbCdEfGhIjKlMnOpQrSt_-';
		expect(feedPath(token)).toBe(`/feed/${token}.ics`);
		expect(feedToken(feedPath(token))).toBe(token);
		expect(feedToken(`/feed/${token}`)).toBeNull();
		expect(feedToken(`/feed/${token}.ics/x`)).toBeNull();
		expect(feedToken('/feed/short.ics')).toBeNull();
		expect(isFeedPath('/feed/anything')).toBe(true);
		expect(isFeedPath('/feeds')).toBe(false);
	});
});

describe('parseTokenOp', () => {
	it('checks the name, the scope and the id', () => {
		expect(parseTokenOp({ op: 'create', name: '  Phone \n cal ', scope: 'plan:feed' })).toEqual({
			op: 'create',
			name: 'Phone cal',
			scope: 'plan:feed'
		});
		expect(parseTokenOp({ op: 'create', name: '', scope: 'plan:feed' })).toMatch(/name/);
		expect(parseTokenOp({ op: 'create', name: 'x'.repeat(81), scope: 'plan:feed' })).toMatch(/name/);
		expect(parseTokenOp({ op: 'create', name: 'A', scope: 'api' }, ['plan:feed'])).toMatch(/scope/);
		expect(parseTokenOp({ op: 'create', name: 'A', scope: 'admin' })).toMatch(/scope/);
		expect(parseTokenOp({ op: 'create', name: 'A', scope: 'api', canWrite: false })).toEqual({ op: 'create', name: 'A', scope: 'api', canWrite: false });
		expect(parseTokenOp({ op: 'create', name: 'A', scope: 'api' })).toEqual({ op: 'create', name: 'A', scope: 'api', canWrite: true });
		expect(parseTokenOp({ op: 'create', name: 'A', scope: 'api', canWrite: 'no' })).toMatch(/canWrite/);
		expect(parseTokenOp({ op: 'revoke', id: 3 })).toEqual({ op: 'revoke', id: 3 });
		expect(parseTokenOp({ op: 'revoke', id: '3' })).toMatch(/id/);
		expect(parseTokenOp({ op: 'revoke', id: 0 })).toMatch(/id/);
		expect(parseTokenOp([])).toMatch(/object/);
	});
});
