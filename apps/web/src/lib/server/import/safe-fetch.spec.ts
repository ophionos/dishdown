import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fetchPublic, FetchError, isBlockedAddress } from './safe-fetch.ts';

let server: Server;
let base: string;
const onlyLoopback = (address: string) => address !== '127.0.0.1';

beforeAll(async () => {
	server = createServer((req, res) => {
		const path = req.url ?? '/';
		if (path === '/page') {
			res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
			res.end('<h1>Olá</h1>');
		} else if (path === '/gzip') {
			res.writeHead(200, { 'content-type': 'text/plain', 'content-encoding': 'gzip' });
			res.end(gzipSync('a'.repeat(5000)));
		} else if (path === '/big-declared') {
			res.writeHead(200, { 'content-length': '5000' });
			res.end('b'.repeat(5000));
		} else if (path === '/big-chunked') {
			res.writeHead(200);
			for (let i = 0; i < 10; i++) res.write('c'.repeat(500));
			res.end();
		} else if (path === '/to-page') {
			res.writeHead(302, { location: '/page' });
			res.end();
		} else if (path === '/to-private') {
			res.writeHead(301, { location: 'http://10.0.0.1/' });
			res.end();
		} else if (path === '/to-file') {
			res.writeHead(302, { location: 'file:///etc/passwd' });
			res.end();
		} else if (path === '/loop') {
			res.writeHead(302, { location: '/loop' });
			res.end();
		} else if (path === '/missing') {
			res.writeHead(404);
			res.end();
		} else if (path === '/gzip-stall') {
			// Headers and part of a gzip body, then nothing.
			res.writeHead(200, { 'content-encoding': 'gzip' });
			res.write(gzipSync('d'.repeat(50_000)).subarray(0, 40));
		} else if (path === '/slow') {
			// Never answers; the client's time limit ends it.
		}
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
	server.closeAllConnections();
	await new Promise((resolve) => server.close(resolve));
});

describe('isBlockedAddress', () => {
	it('blocks loopback, private, link-local and mapped addresses', () => {
		for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:8.8.8.8', '2002:c0a8:101::1', '64:ff9b:1::a00:1', '192.88.99.1', 'not an ip']) {
			expect(isBlockedAddress(ip), ip).toBe(true);
		}
	});

	it('allows public addresses', () => {
		for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111']) {
			expect(isBlockedAddress(ip), ip).toBe(false);
		}
	});
});

describe('fetchPublic', () => {
	it('refuses a loopback IP literal and a name that resolves to loopback', async () => {
		await expect(fetchPublic(`${base}/page`)).rejects.toThrow('Import only reads public web addresses.');
		const port = new URL(base).port;
		await expect(fetchPublic(`http://localhost:${port}/page`)).rejects.toThrow('Import only reads public web addresses.');
		await expect(fetchPublic('http://[::1]/')).rejects.toThrow('Import only reads public web addresses.');
	});

	it('refuses other schemes and addresses with user info', async () => {
		await expect(fetchPublic('file:///etc/passwd')).rejects.toThrow('Import reads only http and https addresses.');
		await expect(fetchPublic('ftp://example.com/')).rejects.toThrow(FetchError);
		await expect(fetchPublic('http://user:pw@example.com/')).rejects.toThrow('Import only reads public web addresses.');
		await expect(fetchPublic('not a url')).rejects.toThrow('That is not a web address.');
	});

	it('reads a page, follows a redirect, and decompresses gzip', async () => {
		const page = await fetchPublic(`${base}/to-page`, { isBlocked: onlyLoopback });
		expect(page.url).toBe(`${base}/page`);
		expect(page.contentType).toContain('text/html');
		expect(page.body.toString('utf8')).toBe('<h1>Olá</h1>');
		const gz = await fetchPublic(`${base}/gzip`, { isBlocked: onlyLoopback });
		expect(gz.body.toString()).toBe('a'.repeat(5000));
	});

	it('checks a redirect target again', async () => {
		await expect(fetchPublic(`${base}/to-private`, { isBlocked: onlyLoopback })).rejects.toThrow('Import only reads public web addresses.');
		await expect(fetchPublic(`${base}/to-file`, { isBlocked: onlyLoopback })).rejects.toThrow('Import reads only http and https addresses.');
		await expect(fetchPublic(`${base}/loop`, { isBlocked: onlyLoopback })).rejects.toThrow('The page redirects too many times.');
	});

	it('stops at the size limit, declared or not, also after decompression', async () => {
		const opts = { isBlocked: onlyLoopback, maxBytes: 1024 * 1024 * 0.001 };
		await expect(fetchPublic(`${base}/big-declared`, opts)).rejects.toThrow(/^The download is over/);
		await expect(fetchPublic(`${base}/big-chunked`, opts)).rejects.toThrow(/^The download is over/);
		await expect(fetchPublic(`${base}/gzip`, opts)).rejects.toThrow(/^The download is over/);
		await expect(fetchPublic(`${base}/big-declared`, opts)).rejects.toMatchObject({ code: 'fetchTooLarge', params: { mb: 0 } });
	});

	it('connects through the guarded lookup when it allows the name', async () => {
		// An IP literal skips `lookup`; a name goes through it (with `all: true` under autoSelectFamily).
		const port = new URL(base).port;
		const page = await fetchPublic(`http://localhost:${port}/page`, { isBlocked: (a) => a !== '127.0.0.1' && a !== '::1' });
		expect(page.body.toString('utf8')).toBe('<h1>Olá</h1>');
	});

	it('ends a stalled compressed body at the time limit', async () => {
		await expect(fetchPublic(`${base}/gzip-stall`, { isBlocked: onlyLoopback, timeoutMs: 300 })).rejects.toThrow('The site took too long to answer.');
	});

	it('reports an error status and the time limit', async () => {
		await expect(fetchPublic(`${base}/missing`, { isBlocked: onlyLoopback })).rejects.toThrow('The site answered 404.');
		await expect(fetchPublic(`${base}/slow`, { isBlocked: onlyLoopback, timeoutMs: 200 })).rejects.toThrow('The site took too long to answer.');
		await expect(fetchPublic(`${base}/missing`, { isBlocked: onlyLoopback })).rejects.toMatchObject({ code: 'fetchStatus', params: { status: 404 } });
		await expect(fetchPublic(`${base}/slow`, { isBlocked: onlyLoopback, timeoutMs: 200 })).rejects.toMatchObject({ code: 'fetchTimeout' });
	});

	it('gives refused addresses a code for the page text', async () => {
		await expect(fetchPublic(`${base}/page`)).rejects.toMatchObject({ code: 'fetchNotPublic' });
		await expect(fetchPublic('http://[::1]/')).rejects.toMatchObject({ code: 'fetchNotPublic' });
		await expect(fetchPublic('ftp://example.com/')).rejects.toMatchObject({ code: 'fetchHttpOnly' });
		await expect(fetchPublic('not a url')).rejects.toMatchObject({ code: 'fetchNotUrl' });
		await expect(fetchPublic(`${base}/loop`, { isBlocked: onlyLoopback })).rejects.toMatchObject({ code: 'fetchRedirects' });
	});
});
