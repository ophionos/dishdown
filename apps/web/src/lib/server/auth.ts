/**
 * Authentication. One `Authenticator` answers
 * every request in `hooks.server.ts`, so a new mode is one branch here.
 *
 * - `none`: no login, no user id.
 * - `basic`: HTTP basic auth with one shared password (any user name). The
 *   password is stored as an scrypt hash (`scrypt$<log2 N>$<r>$<p>$<salt>$<hash>`,
 *   base64url), made by `scripts/hash-password.mjs`. Actions carry no user id.
 * - `header`: the user id comes from a header that a reverse proxy sets. Only a
 *   request whose socket address is a trusted proxy may use it; any other
 *   request is refused, with or without the header. The socket address comes
 *   from the Node request, never from X-Forwarded-For or adapter-node's
 *   ADDRESS_HEADER: either one is a value that the client can send.
 *
 * Share links and `/health` need no login (`isPublicPath`).
 *
 * Roles (#139): a signed-in request is "full" (every change) or "read-only"
 * (it sees the recipes, the plan and the list and checks off list items). In
 * `basic` mode an optional second password signs in as read-only; in
 * `header` mode `DISHDOWN_READ_ONLY_USERS` names the proxy users that are
 * read-only. `hooks.server.ts` refuses every other change of a read-only
 * request (`readOnlyRefusal`).
 */
import { createHash, randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { BlockList, isIP } from 'node:net';
import { isSharePath } from '#lib/share-types.ts';
import { ConfigError } from './config.ts';

export const AUTH_MODES = ['none', 'basic', 'header'] as const;
export type AuthMode = (typeof AUTH_MODES)[number];

export const DEFAULT_AUTH_HEADER = 'tailscale-user-login';

/** What a signed-in request may change (#139). API and feed tokens have their own rights. */
export const ROLES = ['full', 'read-only'] as const;
export type Role = (typeof ROLES)[number];
export const MAX_USER_ID = 200;

/** A parsed scrypt hash. */
export interface PasswordHash {
	logN: number;
	r: number;
	p: number;
	salt: Buffer;
	hash: Buffer;
}

/** True when an address (as the socket gives it) is a trusted proxy. */
export type TrustedProxies = (address: string | undefined) => boolean;

export type AuthConfig =
	| { mode: 'none' }
	/** `readOnlyHash`: the optional second password, which signs in as read-only. */
	| { mode: 'basic'; hash: PasswordHash; readOnlyHash: PasswordHash | null }
	/** `readOnlyUsers`: proxy user names, lower case, that are read-only. */
	| { mode: 'header'; header: string; trusted: TrustedProxies; readOnlyUsers: ReadonlySet<string> };

export type AuthResult =
	| { kind: 'user'; userId: string | null; role: Role }
	/** 401 with a Basic challenge. */
	| { kind: 'challenge' }
	/** 403: this request may not use the app at all. The text is in `messages.auth[reason]`. */
	| { kind: 'forbidden'; reason: 'notThroughProxy' | 'noUser' };

// ── Password hashes ───────────────────────────────────────────────────────────

const DEFAULT_LOG_N = 15;
const DEFAULT_R = 8;
const DEFAULT_P = 1;
const KEY_LENGTH = 32;
const B64URL = /^[A-Za-z0-9_-]+$/;

function scryptAsync(password: string, salt: Buffer, length: number, options: ScryptOptions): Promise<Buffer> {
	return new Promise((resolve, reject) => {
		scrypt(password, salt, length, options, (error, key) => (error ? reject(error) : resolve(key)));
	});
}

function scryptOptions(h: Pick<PasswordHash, 'logN' | 'r' | 'p'>): ScryptOptions {
	const N = 2 ** h.logN;
	// The default maxmem (32 MiB) is exactly 128·N·r for N = 2^15, r = 8, which scrypt refuses.
	return { N, r: h.r, p: h.p, maxmem: 256 * N * h.r };
}

/** A new hash in the stored format. `scripts/hash-password.mjs` makes the same one. */
export async function hashPassword(password: string, options: { logN?: number } = {}): Promise<string> {
	const params = { logN: options.logN ?? DEFAULT_LOG_N, r: DEFAULT_R, p: DEFAULT_P };
	const salt = randomBytes(16);
	const key = await scryptAsync(password.normalize('NFC'), salt, KEY_LENGTH, scryptOptions(params));
	return `scrypt$${params.logN}$${params.r}$${params.p}$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

export function parsePasswordHash(text: string): PasswordHash {
	const bad = (): ConfigError =>
		new ConfigError('The password hash is not valid. Make one with "npm run hash-password" (format scrypt$N$r$p$salt$hash).');
	const parts = text.trim().split('$');
	if (parts.length !== 6 || parts[0] !== 'scrypt') throw bad();
	const [, n, r, p, salt, hash] = parts as [string, string, string, string, string, string];
	const int = (s: string, min: number, max: number): number => {
		if (!/^\d+$/.test(s)) throw bad();
		const v = Number(s);
		if (v < min || v > max) throw bad();
		return v;
	};
	if (!B64URL.test(salt) || !B64URL.test(hash)) throw bad();
	const parsed: PasswordHash = {
		logN: int(n, 10, 22),
		r: int(r, 1, 32),
		p: int(p, 1, 16),
		salt: Buffer.from(salt, 'base64url'),
		hash: Buffer.from(hash, 'base64url')
	};
	if (parsed.salt.length < 8 || parsed.hash.length < 16) throw bad();
	return parsed;
}

export async function verifyPassword(password: string, stored: PasswordHash): Promise<boolean> {
	const key = await scryptAsync(password.normalize('NFC'), stored.salt, stored.hash.length, scryptOptions(stored));
	return timingSafeEqual(key, stored.hash);
}

// ── Trusted proxies ───────────────────────────────────────────────────────────

const MAPPED_V4 = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i;

/**
 * Parses `DISHDOWN_TRUSTED_PROXIES` (addresses and CIDRs, comma-separated).
 * IPv4 and IPv6 rules are in separate lists: a BlockList matches plain IPv4
 * against an IPv6 rule for `::ffff:0:0/96` (CLAUDE.md trap). A peer written as
 * an IPv4-mapped IPv6 address (dual-stack sockets) is read as IPv4.
 */
export function parseTrustedProxies(text: string): TrustedProxies {
	const v4 = new BlockList();
	const v6 = new BlockList();
	const entries = text
		.split(',')
		.map((s) => s.trim())
		.filter((s) => s !== '');
	if (entries.length === 0) throw new ConfigError('DISHDOWN_TRUSTED_PROXIES is empty. List the proxy addresses or CIDRs, comma-separated.');
	for (const entry of entries) {
		const bad = new ConfigError(`DISHDOWN_TRUSTED_PROXIES: "${entry}" is not an IP address or a CIDR.`);
		const [address = '', prefix, extra] = entry.split('/');
		const family = isIP(address);
		if (family === 0 || extra !== undefined) throw bad;
		const type = family === 4 ? 'ipv4' : 'ipv6';
		const list = family === 4 ? v4 : v6;
		if (prefix === undefined) {
			list.addAddress(address, type);
			continue;
		}
		const max = family === 4 ? 32 : 128;
		if (!/^\d{1,3}$/.test(prefix) || Number(prefix) > max) throw bad;
		list.addSubnet(address, Number(prefix), type);
	}
	return (address) => {
		if (!address) return false;
		const mapped = MAPPED_V4.exec(address)?.[1];
		const plain = mapped ?? address;
		const family = isIP(plain);
		if (family === 4) return v4.check(plain, 'ipv4');
		if (family === 6) return v6.check(plain, 'ipv6');
		return false;
	};
}

// ── Configuration ─────────────────────────────────────────────────────────────

type Env = Readonly<Record<string, string | undefined>>;

const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;

/**
 * A password hash from `<name>` or the file in `<name>_FILE`, or null when
 * neither is set. Both set, an unreadable file or a bad hash is a ConfigError.
 */
function readHash(env: Env, name: string, readFile: (path: string) => string): PasswordHash | null {
	const inline = env[name]?.trim() || '';
	const file = env[`${name}_FILE`]?.trim() || '';
	if (inline && file) throw new ConfigError(`Set ${name} or ${name}_FILE, not both.`);
	if (!inline && !file) return null;
	let text = inline;
	if (file) {
		try {
			text = readFile(file);
		} catch {
			throw new ConfigError(`${name}_FILE: cannot read ${file}.`);
		}
	}
	return parsePasswordHash(text);
}

/**
 * `DISHDOWN_READ_ONLY_USERS`: proxy user names, comma-separated. Compared
 * without case: a name listed as "Bob@example.com" also makes "bob@example.com"
 * read-only, so a difference in case never gives more rights.
 */
export function parseUserList(text: string): ReadonlySet<string> {
	const names = text
		.split(',')
		.map((s) => s.trim().toLowerCase())
		.filter((s) => s !== '');
	for (const name of names) {
		if (name.length > MAX_USER_ID) throw new ConfigError(`DISHDOWN_READ_ONLY_USERS: a user name is longer than ${MAX_USER_ID} characters.`);
	}
	return new Set(names);
}

/** Reads the auth variables. A bad or incomplete setting stops the server (ConfigError). */
export function parseAuthConfig(env: Env, readFile: (path: string) => string = (p) => readFileSync(p, 'utf8')): AuthConfig {
	const mode = env.DISHDOWN_AUTH?.trim() || 'none';
	if (!(AUTH_MODES as readonly string[]).includes(mode)) {
		throw new ConfigError(`DISHDOWN_AUTH="${mode}" is not a known mode. Use one of: ${AUTH_MODES.join(', ')}.`);
	}
	if (mode !== 'header' && env.DISHDOWN_READ_ONLY_USERS?.trim()) {
		throw new ConfigError('DISHDOWN_READ_ONLY_USERS works only with DISHDOWN_AUTH=header. In basic mode, set a read-only password (DISHDOWN_BASIC_READ_ONLY_PASSWORD_HASH).');
	}
	if (mode !== 'basic' && (env.DISHDOWN_BASIC_READ_ONLY_PASSWORD_HASH?.trim() || env.DISHDOWN_BASIC_READ_ONLY_PASSWORD_HASH_FILE?.trim())) {
		throw new ConfigError('DISHDOWN_BASIC_READ_ONLY_PASSWORD_HASH works only with DISHDOWN_AUTH=basic. In header mode, list the read-only users in DISHDOWN_READ_ONLY_USERS.');
	}
	if (mode === 'basic') {
		const hash = readHash(env, 'DISHDOWN_BASIC_PASSWORD_HASH', readFile);
		if (hash === null) {
			throw new ConfigError('DISHDOWN_AUTH=basic needs DISHDOWN_BASIC_PASSWORD_HASH or DISHDOWN_BASIC_PASSWORD_HASH_FILE. Make a hash with "npm run hash-password".');
		}
		return { mode, hash, readOnlyHash: readHash(env, 'DISHDOWN_BASIC_READ_ONLY_PASSWORD_HASH', readFile) };
	}
	if (mode === 'header') {
		const proxies = env.DISHDOWN_TRUSTED_PROXIES?.trim() || '';
		if (!proxies) {
			throw new ConfigError(
				'DISHDOWN_AUTH=header needs DISHDOWN_TRUSTED_PROXIES: the addresses of the proxy that sets the user header. Without it, any client could send the header.'
			);
		}
		const header = env.DISHDOWN_AUTH_HEADER?.trim() || DEFAULT_AUTH_HEADER;
		if (!HEADER_NAME.test(header)) throw new ConfigError(`DISHDOWN_AUTH_HEADER="${header}" is not a header name.`);
		return { mode, header: header.toLowerCase(), trusted: parseTrustedProxies(proxies), readOnlyUsers: parseUserList(env.DISHDOWN_READ_ONLY_USERS ?? '') };
	}
	return { mode: 'none' };
}

// ── Requests ──────────────────────────────────────────────────────────────────

/** Paths that need no login: share links ("bypass auth by design") and the health check. */
export function isPublicPath(pathname: string): boolean {
	return isSharePath(pathname) || pathname === '/health';
}

/**
 * The address of the peer that opened the connection. With adapter-node this
 * is the Node socket. `getClientAddress` is used only without a Node request
 * (vite dev), because adapter-node answers it from ADDRESS_HEADER when that is set.
 */
export function peerAddress(event: {
	platform?: { req?: { socket?: { remoteAddress?: string } } } | undefined;
	getClientAddress: () => string;
}): string | undefined {
	const req = event.platform?.req;
	if (req) return req.socket?.remoteAddress;
	try {
		return event.getClientAddress();
	} catch {
		return undefined;
	}
}

const CACHE_LIMIT = 64;

export class Authenticator {
	/** SHA-256 of `Authorization` values that passed, with their role, so scrypt runs once per value. */
	private readonly verified = new Map<string, Role>();
	private readonly failDelayMs: number;

	constructor(
		readonly config: AuthConfig,
		options: { failDelayMs?: number } = {}
	) {
		this.failDelayMs = options.failDelayMs ?? 1000;
	}

	get mode(): AuthMode {
		return this.config.mode;
	}

	async check(pathname: string, headers: Headers, peer: string | undefined): Promise<AuthResult> {
		// A public path (a share link, `/health`) has no user. It counts as read-only: the share
		// routes check their own token and never ask for a role.
		if (isPublicPath(pathname)) return { kind: 'user', userId: null, role: 'read-only' };
		if (this.config.mode === 'none') return { kind: 'user', userId: null, role: 'full' };
		if (this.config.mode === 'basic') return this.checkBasic(headers.get('authorization'), this.config);
		return this.checkHeader(headers, peer, this.config);
	}

	private async checkBasic(value: string | null, config: Extract<AuthConfig, { mode: 'basic' }>): Promise<AuthResult> {
		if (!value) return { kind: 'challenge' };
		const digest = createHash('sha256').update(value).digest('base64url');
		const known = this.verified.get(digest);
		if (known) return { kind: 'user', userId: null, role: known };
		const password = basicPassword(value);
		// The full password is tried first: when both hashes hold the same password, it signs in as full.
		let role: Role | null = null;
		if (password !== null) {
			if (await verifyPassword(password, config.hash)) role = 'full';
			else if (config.readOnlyHash && (await verifyPassword(password, config.readOnlyHash))) role = 'read-only';
		}
		if (role) {
			if (this.verified.size >= CACHE_LIMIT) this.verified.clear();
			this.verified.set(digest, role);
			return { kind: 'user', userId: null, role };
		}
		// A slow answer to a wrong password. No lockout: behind a proxy every
		// client has the proxy's address, so a lockout would lock out everyone.
		if (this.failDelayMs > 0) await new Promise((r) => setTimeout(r, this.failDelayMs));
		return { kind: 'challenge' };
	}

	private checkHeader(headers: Headers, peer: string | undefined, config: Extract<AuthConfig, { mode: 'header' }>): AuthResult {
		if (!config.trusted(peer)) return { kind: 'forbidden', reason: 'notThroughProxy' };
		const user = headers.get(config.header)?.trim() ?? '';
		if (user === '' || user.length > MAX_USER_ID) return { kind: 'forbidden', reason: 'noUser' };
		return { kind: 'user', userId: user, role: config.readOnlyUsers.has(user.toLowerCase()) ? 'read-only' : 'full' };
	}
}

/** The password from a Basic `Authorization` value, or null. The user name is ignored. */
function basicPassword(value: string): string | null {
	const match = /^basic\s+([A-Za-z0-9+/]+={0,2})\s*$/i.exec(value);
	if (!match) return null;
	const decoded = Buffer.from(match[1]!, 'base64').toString('utf8');
	const colon = decoded.indexOf(':');
	return colon === -1 ? null : decoded.slice(colon + 1);
}
