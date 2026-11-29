import { describe, expect, it } from 'vitest';
import { withSecurityHeaders } from './security-headers.ts';

describe('withSecurityHeaders', () => {
	it('stops other sites from framing a page and the browser from sniffing types', () => {
		const res = withSecurityHeaders(new Response('<p>x</p>', { headers: { 'content-type': 'text/html' } }));
		expect(res.headers.get('x-frame-options')).toBe('SAMEORIGIN');
		expect(res.headers.get('content-security-policy')).toBe("frame-ancestors 'self'");
		expect(res.headers.get('x-content-type-options')).toBe('nosniff');
	});

	it('keeps a policy the route set itself (the SVG sandbox)', () => {
		const own = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
		const res = withSecurityHeaders(new Response('', { headers: { 'content-security-policy': own } }));
		expect(res.headers.get('content-security-policy')).toBe(own);
		expect(res.headers.get('x-frame-options')).toBe('SAMEORIGIN');
	});

	it('answers a response with the same status and body', async () => {
		const res = withSecurityHeaders(new Response('gone', { status: 404 }));
		expect(res.status).toBe(404);
		expect(await res.text()).toBe('gone');
	});
});
