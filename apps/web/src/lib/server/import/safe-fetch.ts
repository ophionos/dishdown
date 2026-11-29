/**
 * Fetches a page or an image from a public host for recipe import
 * (http and https only; loopback, private
 * and link-local addresses are refused, also after a redirect; 5 MB and 15 s).
 *
 * The address check runs where the connection is made: a `lookup` function
 * checks every address that DNS gives, so a name that resolves to 127.0.0.1
 * is refused too. Node skips `lookup` for an IP literal, so a literal host is
 * checked before the request. Redirects are followed here, one at a time, and
 * each new URL goes through the same checks.
 */
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import { pipeline, type Readable } from 'node:stream';
import type { ErrorCode, ErrorParams } from '#lib/error-codes.ts';

export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const IMPORT_TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 5;
const USER_AGENT = 'Mozilla/5.0 (compatible; Dishdown recipe import)';

/** A fetch failure: an English message, and a code for the import form's text (`lib/error-codes.ts`). */
export class FetchError extends Error {
	constructor(
		readonly code: ErrorCode,
		message: string,
		readonly params?: ErrorParams
	) {
		super(message);
		this.name = 'FetchError';
	}
}

const BLOCKED = new BlockList();
for (const [net, prefix] of [
	['0.0.0.0', 8], // "this" network
	['10.0.0.0', 8],
	['100.64.0.0', 10], // carrier-grade NAT
	['127.0.0.0', 8],
	['169.254.0.0', 16], // link-local
	['172.16.0.0', 12],
	['192.0.0.0', 24],
	['192.0.2.0', 24], // documentation
	['192.88.99.0', 24], // 6to4 relay anycast
	['192.168.0.0', 16],
	['198.18.0.0', 15], // benchmarking
	['198.51.100.0', 24],
	['203.0.113.0', 24],
	['224.0.0.0', 4], // multicast
	['240.0.0.0', 4], // reserved, broadcast
] as const) {
	BLOCKED.addSubnet(net, prefix, 'ipv4');
}
for (const [net, prefix] of [
	['::', 128],
	['::1', 128],
	['64:ff9b::', 96], // NAT64
	['64:ff9b:1::', 48], // local-use NAT64 (RFC 8215)
	['2001:db8::', 32], // documentation
	['2002::', 16], // 6to4: embeds an IPv4 address, private ones too
	['fc00::', 7], // unique local
	['fe80::', 10], // link-local
	['ff00::', 8], // multicast
] as const) {
	BLOCKED.addSubnet(net, prefix, 'ipv6');
}
// IPv4-mapped IPv6 (::ffff:a.b.c.d) is refused whatever the embedded address.
// It is a separate list: BlockList also matches plain IPv4 against this rule.
const MAPPED = new BlockList();
MAPPED.addSubnet('::ffff:0:0', 96, 'ipv6');

/** True for an address that import must never connect to (and for text that is not an IP). */
export function isBlockedAddress(address: string): boolean {
	const family = isIP(address);
	if (family === 0) return true;
	if (family === 6 && MAPPED.check(address, 'ipv6')) return true;
	return BLOCKED.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

export interface FetchOptions {
	maxBytes?: number;
	timeoutMs?: number;
	/** The Accept header. */
	accept?: string;
	/** For specs only: replaces the address check. */
	isBlocked?: (address: string) => boolean;
}

export interface FetchResult {
	/** The URL after redirects. */
	url: string;
	contentType: string;
	body: Buffer;
}

const NOT_PUBLIC = 'Import only reads public web addresses.';
const notPublic = (): FetchError => new FetchError('fetchNotPublic', NOT_PUBLIC);

function checkedUrl(raw: string, base?: URL): URL {
	let url: URL;
	try {
		url = new URL(raw, base);
	} catch {
		throw new FetchError('fetchNotUrl', 'That is not a web address.');
	}
	if (url.protocol !== 'http:' && url.protocol !== 'https:') {
		throw new FetchError('fetchHttpOnly', 'Import reads only http and https addresses.');
	}
	if (url.username || url.password) throw notPublic();
	return url;
}

function guardedLookup(isBlocked: (address: string) => boolean): LookupFunction {
	return (hostname, options, callback) => {
		dnsLookup(hostname, { ...options, all: true }, (err, addresses: LookupAddress[]) => {
			if (err) {
				callback(err, '', 4);
				return;
			}
			// Refuse the name when any of its addresses is private: the socket
			// may try them in any order.
			if (addresses.length === 0 || addresses.some((a) => isBlocked(a.address))) {
				callback(notPublic() as NodeJS.ErrnoException, '', 4);
				return;
			}
			if (options.all) {
				(callback as unknown as (e: null, a: LookupAddress[]) => void)(null, addresses);
			} else {
				callback(null, addresses[0]!.address, addresses[0]!.family);
			}
		});
	};
}

/**
 * The body stream, decompressed. `pipeline`, not `pipe`: an abort or a reset
 * of `res` must reach the stream that is read, or a stalled compressed body
 * waits for ever and `res`'s error has no listener.
 */
function decoded(res: IncomingMessage): Readable {
	const encoding = String(res.headers['content-encoding'] ?? '').trim().toLowerCase();
	const decompressor =
		encoding === 'gzip' || encoding === 'x-gzip'
			? createGunzip()
			: encoding === 'deflate'
				? createInflate()
				: encoding === 'br'
					? createBrotliDecompress()
					: null;
	if (!decompressor) return res;
	pipeline(res, decompressor, () => {
		// The error, if any, reaches the reader through `decompressor`.
	});
	return decompressor;
}

/**
 * GETs `rawUrl` from a public host. Answers the body of a 2xx response.
 * Throws FetchError for a refused address, a redirect loop, an error status,
 * a body over the limit, or the time limit.
 */
export async function fetchPublic(rawUrl: string, options: FetchOptions = {}): Promise<FetchResult> {
	const maxBytes = options.maxBytes ?? IMPORT_MAX_BYTES;
	const isBlocked = options.isBlocked ?? isBlockedAddress;
	const lookup = guardedLookup(isBlocked);
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? IMPORT_TIMEOUT_MS);
	try {
		let url = checkedUrl(rawUrl);
		for (let hop = 0; ; hop++) {
			const host = url.hostname.replace(/^\[|\]$/g, '');
			if (isIP(host) !== 0 && isBlocked(host)) throw notPublic();
			const res = await new Promise<IncomingMessage>((resolve, reject) => {
				const req = (url.protocol === 'https:' ? httpsRequest : httpRequest)(
					url,
					{
						method: 'GET',
						lookup,
						signal: controller.signal,
						headers: {
							'user-agent': USER_AGENT,
							accept: options.accept ?? '*/*',
							'accept-encoding': 'gzip, deflate, br',
						},
					},
					resolve,
				);
				req.on('error', reject);
				req.end();
			});
			const status = res.statusCode ?? 0;
			if (status >= 300 && status < 400 && res.headers.location) {
				res.resume();
				if (hop >= MAX_REDIRECTS) throw new FetchError('fetchRedirects', 'The page redirects too many times.');
				url = checkedUrl(res.headers.location, url);
				continue;
			}
			if (status < 200 || status >= 300) {
				res.resume();
				throw new FetchError('fetchStatus', `The site answered ${status}.`, { status });
			}
			const declared = Number(res.headers['content-length']);
			if (Number.isFinite(declared) && declared > maxBytes) {
				res.destroy();
				throw tooLarge(maxBytes);
			}
			const chunks: Buffer[] = [];
			let size = 0;
			const stream = decoded(res);
			for await (const chunk of stream as AsyncIterable<Buffer>) {
				size += chunk.length;
				if (size > maxBytes) {
					res.destroy();
					stream.destroy();
					throw tooLarge(maxBytes);
				}
				chunks.push(chunk);
			}
			return {
				url: url.href,
				contentType: String(res.headers['content-type'] ?? ''),
				body: Buffer.concat(chunks),
			};
		}
	} catch (err) {
		if (err instanceof FetchError) throw err;
		if (controller.signal.aborted) throw new FetchError('fetchTimeout', 'The site took too long to answer.');
		// DNS and socket errors: the lookup's FetchError arrives wrapped by the socket.
		const cause = err as NodeJS.ErrnoException;
		if (cause?.message === NOT_PUBLIC) throw notPublic();
		const detail = cause?.code ?? cause?.message ?? 'network error';
		throw new FetchError('fetchFailed', `Could not read the page (${detail}).`, { detail });
	} finally {
		clearTimeout(timer);
	}
}

function tooLarge(maxBytes: number): FetchError {
	const mb = Math.round(maxBytes / 1024 / 1024);
	return new FetchError('fetchTooLarge', `The download is over ${mb} MB.`, { mb });
}
