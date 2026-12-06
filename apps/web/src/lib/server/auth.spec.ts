import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ConfigError } from './config.ts';
import {
	Authenticator,
	hashPassword,
	isPublicPath,
	parseAuthConfig,
	parsePasswordHash,
	parseTrustedProxies,
	parseUserList,
	peerAddress,
	verifyPassword,
	type AuthConfig
} from './auth.ts';

// Small scrypt cost so the suite stays fast. Production hashes use the default.
const FAST = { logN: 10 };

function basicHeader(user: string, password: string): string {
	return `Basic ${Buffer.from(`${user}:${password}`, 'utf8').toString('base64')}`;
}

function headers(init: Record<string, string> = {}): Headers {
	return new Headers(init);
}

const noDelay = { failDelayMs: 0 };

describe('password hashes', () => {
	it('verifies the password it hashed and refuses another', async () => {
		const hash = await hashPassword('correct horse', FAST);
		expect(hash).toMatch(/^scrypt\$10\$8\$1\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
		const parsed = parsePasswordHash(hash);
		expect(await verifyPassword('correct horse', parsed)).toBe(true);
		expect(await verifyPassword('correct horsE', parsed)).toBe(false);
		expect(await verifyPassword('', parsed)).toBe(false);
	});

	it('uses a new salt each time', async () => {
		expect(await hashPassword('x', FAST)).not.toBe(await hashPassword('x', FAST));
	});

	it('handles a password with a colon and non-ASCII characters', async () => {
		const parsed = parsePasswordHash(await hashPassword('pão:açúcar', FAST));
		expect(await verifyPassword('pão:açúcar', parsed)).toBe(true);
	});

	it('refuses malformed hashes as a config error', () => {
		for (const bad of ['', 'plain', 'scrypt$10$8$1$c2FsdA', 'bcrypt$10$8$1$a$b', 'scrypt$x$8$1$a$b', 'scrypt$40$8$1$a$b', 'scrypt$10$8$1$$aGFzaA']) {
			expect(() => parsePasswordHash(bad), bad).toThrow(ConfigError);
		}
	});
});

describe('the hash-password script', () => {
	it('prints a hash that the server accepts, for a password on stdin', async () => {
		const script = fileURLToPath(new URL('../../../scripts/hash-password.mjs', import.meta.url));
		const run = spawnSync(process.execPath, [script, '--log-n=10'], { input: 'secret pão\n', encoding: 'utf8' });
		expect(run.status, run.stderr).toBe(0);
		const hash = run.stdout.trim();
		expect(await verifyPassword('secret pão', parsePasswordHash(hash))).toBe(true);
		expect(await verifyPassword('secret pão\n', parsePasswordHash(hash))).toBe(false);
	});

	it('refuses an empty password', () => {
		const script = fileURLToPath(new URL('../../../scripts/hash-password.mjs', import.meta.url));
		const run = spawnSync(process.execPath, [script], { input: '\n', encoding: 'utf8' });
		expect(run.status).not.toBe(0);
		expect(run.stdout).toBe('');
	});
});

describe('trusted proxies', () => {
	it('matches addresses and CIDRs, IPv4 and IPv6', () => {
		const t = parseTrustedProxies('127.0.0.1, 172.17.0.0/16 ,::1,fd7a:115c:a1e0::/48');
		expect(t('127.0.0.1')).toBe(true);
		expect(t('172.17.4.2')).toBe(true);
		expect(t('172.18.0.1')).toBe(false);
		expect(t('::1')).toBe(true);
		expect(t('fd7a:115c:a1e0:ab12::1')).toBe(true);
		expect(t('fd7a:115c:a1e1::1')).toBe(false);
		expect(t('10.0.0.1')).toBe(false);
	});

	it('reads an IPv4-mapped IPv6 peer as IPv4', () => {
		const t = parseTrustedProxies('127.0.0.1');
		expect(t('::ffff:127.0.0.1')).toBe(true);
		expect(t('::ffff:127.0.0.2')).toBe(false);
	});

	it('does not let an IPv4 rule match IPv6 addresses or the reverse', () => {
		expect(parseTrustedProxies('0.0.0.0/0')('::1')).toBe(false);
		expect(parseTrustedProxies('::/0')('127.0.0.1')).toBe(false);
	});

	it('never matches a missing or invalid address', () => {
		const t = parseTrustedProxies('127.0.0.1');
		expect(t(undefined)).toBe(false);
		expect(t('')).toBe(false);
		expect(t('localhost')).toBe(false);
	});

	it('refuses an empty list and bad entries', () => {
		for (const bad of ['', ' , ', 'localhost', '10.0.0.0/33', '10.0.0.1/x', '::1/129', '1.2.3']) {
			expect(() => parseTrustedProxies(bad), bad).toThrow(ConfigError);
		}
	});
});

describe('parseAuthConfig', () => {
	const files: Record<string, string> = {};
	const readFile = (path: string): string => {
		if (!(path in files)) throw new Error(`ENOENT: ${path}`);
		return files[path]!;
	};

	it('defaults to none', () => {
		expect(parseAuthConfig({}, readFile)).toEqual({ mode: 'none' });
		expect(parseAuthConfig({ DISHDOWN_AUTH: ' ' }, readFile)).toEqual({ mode: 'none' });
	});

	it('stops on an unknown mode, oidc included', () => {
		expect(() => parseAuthConfig({ DISHDOWN_AUTH: 'oidc' }, readFile)).toThrow(/DISHDOWN_AUTH="oidc".*none, basic, header/);
		expect(() => parseAuthConfig({ DISHDOWN_AUTH: 'Basic' }, readFile)).toThrow(ConfigError);
	});

	it('basic: needs exactly one of the hash and the hash file', async () => {
		const hash = await hashPassword('pw', FAST);
		files['/run/secrets/dishdown'] = `${hash}\n`;
		expect(() => parseAuthConfig({ DISHDOWN_AUTH: 'basic' }, readFile)).toThrow(/DISHDOWN_BASIC_PASSWORD_HASH/);
		expect(() =>
			parseAuthConfig({ DISHDOWN_AUTH: 'basic', DISHDOWN_BASIC_PASSWORD_HASH: hash, DISHDOWN_BASIC_PASSWORD_HASH_FILE: '/run/secrets/dishdown' }, readFile)
		).toThrow(/not both/);
		expect(parseAuthConfig({ DISHDOWN_AUTH: 'basic', DISHDOWN_BASIC_PASSWORD_HASH: hash }, readFile).mode).toBe('basic');
		expect(parseAuthConfig({ DISHDOWN_AUTH: 'basic', DISHDOWN_BASIC_PASSWORD_HASH_FILE: '/run/secrets/dishdown' }, readFile).mode).toBe('basic');
		expect(() => parseAuthConfig({ DISHDOWN_AUTH: 'basic', DISHDOWN_BASIC_PASSWORD_HASH_FILE: '/nope' }, readFile)).toThrow(ConfigError);
		expect(() => parseAuthConfig({ DISHDOWN_AUTH: 'basic', DISHDOWN_BASIC_PASSWORD_HASH: 'plain-password' }, readFile)).toThrow(ConfigError);
	});

	it('header: needs trusted proxies and defaults the header name', () => {
		expect(() => parseAuthConfig({ DISHDOWN_AUTH: 'header' }, readFile)).toThrow(/DISHDOWN_TRUSTED_PROXIES/);
		const config = parseAuthConfig({ DISHDOWN_AUTH: 'header', DISHDOWN_TRUSTED_PROXIES: '127.0.0.1' }, readFile);
		expect(config.mode === 'header' && config.header).toBe('tailscale-user-login');
		const custom = parseAuthConfig({ DISHDOWN_AUTH: 'header', DISHDOWN_TRUSTED_PROXIES: '127.0.0.1', DISHDOWN_AUTH_HEADER: 'Remote-User' }, readFile);
		expect(custom.mode === 'header' && custom.header).toBe('remote-user');
		expect(() => parseAuthConfig({ DISHDOWN_AUTH: 'header', DISHDOWN_TRUSTED_PROXIES: '127.0.0.1', DISHDOWN_AUTH_HEADER: 'bad header' }, readFile)).toThrow(ConfigError);
	});

	it('basic: reads an optional read-only password, inline or from a file (#139)', async () => {
		const hash = await hashPassword('pw', FAST);
		const guest = await hashPassword('guest', FAST);
		files['/run/secrets/guest'] = `${guest}\n`;
		const none = parseAuthConfig({ DISHDOWN_AUTH: 'basic', DISHDOWN_BASIC_PASSWORD_HASH: hash }, readFile);
		expect(none.mode === 'basic' && none.readOnlyHash).toBeNull();
		const inline = parseAuthConfig({ DISHDOWN_AUTH: 'basic', DISHDOWN_BASIC_PASSWORD_HASH: hash, DISHDOWN_BASIC_READ_ONLY_PASSWORD_HASH: guest }, readFile);
		expect(inline.mode === 'basic' && inline.readOnlyHash !== null).toBe(true);
		const file = parseAuthConfig({ DISHDOWN_AUTH: 'basic', DISHDOWN_BASIC_PASSWORD_HASH: hash, DISHDOWN_BASIC_READ_ONLY_PASSWORD_HASH_FILE: '/run/secrets/guest' }, readFile);
		expect(file.mode === 'basic' && file.readOnlyHash !== null).toBe(true);
		expect(() =>
			parseAuthConfig(
				{ DISHDOWN_AUTH: 'basic', DISHDOWN_BASIC_PASSWORD_HASH: hash, DISHDOWN_BASIC_READ_ONLY_PASSWORD_HASH: guest, DISHDOWN_BASIC_READ_ONLY_PASSWORD_HASH_FILE: '/run/secrets/guest' },
				readFile
			)
		).toThrow(/not both/);
		expect(() => parseAuthConfig({ DISHDOWN_AUTH: 'basic', DISHDOWN_BASIC_PASSWORD_HASH: hash, DISHDOWN_BASIC_READ_ONLY_PASSWORD_HASH: 'guest' }, readFile)).toThrow(ConfigError);
		// The read-only password alone signs in nobody as full: the full password stays required.
		expect(() => parseAuthConfig({ DISHDOWN_AUTH: 'basic', DISHDOWN_BASIC_READ_ONLY_PASSWORD_HASH: guest }, readFile)).toThrow(/DISHDOWN_BASIC_PASSWORD_HASH/);
	});

	it('refuses a role setting of another mode (#139)', async () => {
		const guest = await hashPassword('guest', FAST);
		expect(() => parseAuthConfig({ DISHDOWN_READ_ONLY_USERS: 'ana' }, readFile)).toThrow(/only with DISHDOWN_AUTH=header/);
		expect(() => parseAuthConfig({ DISHDOWN_AUTH: 'basic', DISHDOWN_BASIC_PASSWORD_HASH: guest, DISHDOWN_READ_ONLY_USERS: 'ana' }, readFile)).toThrow(
			/only with DISHDOWN_AUTH=header/
		);
		expect(() => parseAuthConfig({ DISHDOWN_BASIC_READ_ONLY_PASSWORD_HASH: guest }, readFile)).toThrow(/only with DISHDOWN_AUTH=basic/);
		expect(() =>
			parseAuthConfig({ DISHDOWN_AUTH: 'header', DISHDOWN_TRUSTED_PROXIES: '127.0.0.1', DISHDOWN_BASIC_READ_ONLY_PASSWORD_HASH_FILE: '/x' }, readFile)
		).toThrow(/only with DISHDOWN_AUTH=basic/);
	});

	it('header: reads the read-only users (#139)', () => {
		const config = parseAuthConfig({ DISHDOWN_AUTH: 'header', DISHDOWN_TRUSTED_PROXIES: '127.0.0.1', DISHDOWN_READ_ONLY_USERS: ' Guest@Example.com ,, rui ' }, readFile);
		expect(config.mode === 'header' && [...config.readOnlyUsers]).toEqual(['guest@example.com', 'rui']);
		const none = parseAuthConfig({ DISHDOWN_AUTH: 'header', DISHDOWN_TRUSTED_PROXIES: '127.0.0.1' }, readFile);
		expect(none.mode === 'header' && none.readOnlyUsers.size).toBe(0);
		expect(() => parseUserList('a'.repeat(201))).toThrow(ConfigError);
	});
});

describe('isPublicPath', () => {
	it('lets share links and the health check through, nothing else', () => {
		expect(isPublicPath('/s/abc')).toBe(true);
		expect(isPublicPath('/s/abc/images/x.jpg')).toBe(true);
		expect(isPublicPath('/s/abc/__data.json')).toBe(true);
		expect(isPublicPath('/health')).toBe(true);
		expect(isPublicPath('/')).toBe(false);
		expect(isPublicPath('/settings')).toBe(false);
		expect(isPublicPath('/api/list')).toBe(false);
		expect(isPublicPath('/healthz')).toBe(false);
		expect(isPublicPath('/s')).toBe(false);
	});
});

describe('Authenticator', () => {
	it('none: everyone, no user id', async () => {
		const auth = new Authenticator({ mode: 'none' }, noDelay);
		expect(await auth.check('/', headers(), '10.0.0.9')).toEqual({ kind: 'user', userId: null, role: 'full' });
	});

	describe('basic', () => {
		async function basic(): Promise<Authenticator> {
			const config: AuthConfig = { mode: 'basic', hash: parsePasswordHash(await hashPassword('s3cret', FAST)), readOnlyHash: null };
			return new Authenticator(config, noDelay);
		}

		it('asks for credentials, with a realm', async () => {
			const result = await (await basic()).check('/', headers(), '127.0.0.1');
			expect(result.kind).toBe('challenge');
		});

		it('accepts the password with any user name, and gives no user id', async () => {
			const auth = await basic();
			expect(await auth.check('/', headers({ authorization: basicHeader('ana', 's3cret') }), '127.0.0.1')).toEqual({ kind: 'user', userId: null, role: 'full' });
			expect(await auth.check('/', headers({ authorization: basicHeader('', 's3cret') }), '127.0.0.1')).toEqual({ kind: 'user', userId: null, role: 'full' });
		});

		it('refuses a wrong password, a wrong scheme and garbage', async () => {
			const auth = await basic();
			for (const value of [basicHeader('ana', 'S3cret'), basicHeader('ana', ''), 'Bearer abc', 'Basic', 'Basic !!!', `Basic ${Buffer.from('no-colon').toString('base64')}`]) {
				expect((await auth.check('/', headers({ authorization: value }), '127.0.0.1')).kind, value).toBe('challenge');
			}
		});

		it('accepts the scheme name in any case', async () => {
			const auth = await basic();
			const value = basicHeader('ana', 's3cret').replace('Basic', 'basic');
			expect((await auth.check('/', headers({ authorization: value }), '127.0.0.1')).kind).toBe('user');
		});

		it('lets public paths through without credentials', async () => {
			const auth = await basic();
			expect(await auth.check('/s/token', headers(), '10.0.0.9')).toEqual({ kind: 'user', userId: null, role: 'read-only' });
			expect(await auth.check('/health', headers(), '10.0.0.9')).toEqual({ kind: 'user', userId: null, role: 'read-only' });
		});

		it('signs in with the read-only password as read-only (#139)', async () => {
			const config: AuthConfig = {
				mode: 'basic',
				hash: parsePasswordHash(await hashPassword('s3cret', FAST)),
				readOnlyHash: parsePasswordHash(await hashPassword('guest', FAST))
			};
			const auth = new Authenticator(config, noDelay);
			const guest = headers({ authorization: basicHeader('x', 'guest') });
			expect(await auth.check('/', guest, '127.0.0.1')).toEqual({ kind: 'user', userId: null, role: 'read-only' });
			// The second answer comes from the cache and keeps the role.
			expect(await auth.check('/', guest, '127.0.0.1')).toEqual({ kind: 'user', userId: null, role: 'read-only' });
			expect(await auth.check('/', headers({ authorization: basicHeader('x', 's3cret') }), '127.0.0.1')).toEqual({ kind: 'user', userId: null, role: 'full' });
			expect((await auth.check('/', headers({ authorization: basicHeader('x', 'Guest') }), '127.0.0.1')).kind).toBe('challenge');
		});

		it('signs in as full when both hashes hold the same password', async () => {
			const config: AuthConfig = {
				mode: 'basic',
				hash: parsePasswordHash(await hashPassword('same', FAST)),
				readOnlyHash: parsePasswordHash(await hashPassword('same', FAST))
			};
			const auth = new Authenticator(config, noDelay);
			expect(await auth.check('/', headers({ authorization: basicHeader('x', 'same') }), '127.0.0.1')).toMatchObject({ role: 'full' });
		});

		it('waits before it answers a wrong password', async () => {
			const config: AuthConfig = { mode: 'basic', hash: parsePasswordHash(await hashPassword('s3cret', FAST)), readOnlyHash: null };
			const auth = new Authenticator(config, { failDelayMs: 150 });
			const start = performance.now();
			await auth.check('/', headers({ authorization: basicHeader('a', 'nope') }), '127.0.0.1');
			expect(performance.now() - start).toBeGreaterThanOrEqual(140);
			const okStart = performance.now();
			await auth.check('/', headers({ authorization: basicHeader('a', 's3cret') }), '127.0.0.1');
			expect(performance.now() - okStart).toBeLessThan(140);
		});
	});

	describe('header', () => {
		const config: AuthConfig = { mode: 'header', header: 'tailscale-user-login', trusted: parseTrustedProxies('127.0.0.1,::1'), readOnlyUsers: parseUserList('Guest@example.com, rui') };

		it('takes the user id from the header when the proxy is trusted', async () => {
			const auth = new Authenticator(config, noDelay);
			expect(await auth.check('/', headers({ 'tailscale-user-login': '  ana@example.com ' }), '127.0.0.1')).toEqual({
				kind: 'user',
				userId: 'ana@example.com',
				role: 'full'
			});
			expect((await auth.check('/', headers({ 'tailscale-user-login': 'rui' }), '::ffff:127.0.0.1')).kind).toBe('user');
		});

		it('refuses an untrusted address, with or without the header', async () => {
			const auth = new Authenticator(config, noDelay);
			expect((await auth.check('/', headers({ 'tailscale-user-login': 'ana' }), '192.168.1.20')).kind).toBe('forbidden');
			expect((await auth.check('/', headers(), '192.168.1.20')).kind).toBe('forbidden');
			expect((await auth.check('/', headers({ 'tailscale-user-login': 'ana' }), undefined)).kind).toBe('forbidden');
		});

		it('never reads X-Forwarded-For', async () => {
			const auth = new Authenticator(config, noDelay);
			const h = headers({ 'tailscale-user-login': 'ana', 'x-forwarded-for': '127.0.0.1' });
			expect((await auth.check('/', h, '192.168.1.20')).kind).toBe('forbidden');
		});

		it('refuses a trusted request without a usable user', async () => {
			const auth = new Authenticator(config, noDelay);
			expect((await auth.check('/', headers(), '127.0.0.1')).kind).toBe('forbidden');
			expect((await auth.check('/', headers({ 'tailscale-user-login': '   ' }), '127.0.0.1')).kind).toBe('forbidden');
			expect((await auth.check('/', headers({ 'tailscale-user-login': 'a'.repeat(201) }), '127.0.0.1')).kind).toBe('forbidden');
			expect((await auth.check('/', headers({ 'tailscale-user-login': 'a'.repeat(200) }), '127.0.0.1')).kind).toBe('user');
		});

		it('makes the listed users read-only, without case (#139)', async () => {
			const auth = new Authenticator(config, noDelay);
			const role = async (user: string) => {
				const r = await auth.check('/', headers({ 'tailscale-user-login': user }), '127.0.0.1');
				return r.kind === 'user' ? r.role : r.kind;
			};
			expect(await role('guest@example.com')).toBe('read-only');
			expect(await role('GUEST@EXAMPLE.COM')).toBe('read-only');
			expect(await role('rui')).toBe('read-only');
			expect(await role('ana@example.com')).toBe('full');
			expect(await role('guest')).toBe('full');
		});

		it('lets public paths through from anywhere', async () => {
			const auth = new Authenticator(config, noDelay);
			expect(await auth.check('/s/token', headers(), '192.168.1.20')).toEqual({ kind: 'user', userId: null, role: 'read-only' });
		});
	});
});

describe('peerAddress', () => {
	it('uses the socket of the Node request, not the client address of the adapter', () => {
		const event = {
			platform: { req: { socket: { remoteAddress: '127.0.0.1' } } },
			getClientAddress: () => '203.0.113.9'
		};
		expect(peerAddress(event)).toBe('127.0.0.1');
	});

	it('falls back to the client address only without a Node request (vite dev)', () => {
		expect(peerAddress({ platform: undefined, getClientAddress: () => '::1' })).toBe('::1');
		expect(
			peerAddress({
				platform: undefined,
				getClientAddress: () => {
					throw new Error('no address');
				}
			})
		).toBeUndefined();
	});
});
