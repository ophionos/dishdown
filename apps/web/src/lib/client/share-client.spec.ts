import { describe, expect, it } from 'vitest';
import { expiryText, shareUrl } from './share-client.ts';

const TOKEN = 'abcdefghijklmnopqrstuv';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const at = (ms: number): string => new Date(NOW.getTime() + ms).toISOString();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describe('shareUrl', () => {
	it('joins the origin and the share path', () => {
		expect(shareUrl('https://kitchen.example', TOKEN)).toBe(`https://kitchen.example/s/${TOKEN}`);
	});

	it('drops a trailing slash of the origin', () => {
		expect(shareUrl('http://localhost:5173/', TOKEN)).toBe(`http://localhost:5173/s/${TOKEN}`);
	});
});

describe('expiryText', () => {
	it('says a link without an expiry never expires, with or without a clock', () => {
		expect(expiryText(null, null, 'en')).toBe('Never expires');
		expect(expiryText(null, NOW, 'en')).toBe('Never expires');
	});

	it('without a clock shows the UTC date, whatever the time zone', () => {
		expect(expiryText('2026-11-23T23:59:59.000Z', null, 'en')).toBe('Expires 2026-11-23');
		expect(expiryText('2026-11-23T00:00:00.000Z', null, 'en')).toBe('Expires 2026-11-23');
	});

	it('shows whole days, rounded down', () => {
		expect(expiryText(at(6 * DAY + 5 * HOUR), NOW, 'en')).toBe('Expires in 6 days');
		expect(expiryText(at(DAY), NOW, 'en')).toBe('Expires in 1 day');
		expect(expiryText(at(2 * DAY - 1), NOW, 'en')).toBe('Expires in 2 days');
		// A new 7-day link, seen a minute later, still reads 7 days.
		expect(expiryText(at(7 * DAY - 60_000), NOW, 'en')).toBe('Expires in 7 days');
		expect(expiryText(at(DAY + 11 * HOUR), NOW, 'en')).toBe('Expires in 1 day');
		expect(expiryText(at(30 * DAY), NOW, 'en')).toBe('Expires in 30 days');
	});

	it('shows whole hours below one day', () => {
		expect(expiryText(at(DAY - 1), NOW, 'en')).toBe('Expires in 23 hours');
		expect(expiryText(at(5 * HOUR + 1000), NOW, 'en')).toBe('Expires in 5 hours');
		expect(expiryText(at(HOUR), NOW, 'en')).toBe('Expires in 1 hour');
	});

	it('shows "less than an hour" below one hour', () => {
		expect(expiryText(at(HOUR - 1), NOW, 'en')).toBe('Expires in less than an hour');
		expect(expiryText(at(1), NOW, 'en')).toBe('Expires in less than an hour');
	});

	it('says "Expired" at the instant and after it', () => {
		expect(expiryText(at(0), NOW, 'en')).toBe('Expired');
		expect(expiryText(at(-1), NOW, 'en')).toBe('Expired');
		expect(expiryText(at(-5 * DAY), NOW, 'en')).toBe('Expired');
	});

	it('does not throw on an unreadable timestamp', () => {
		expect(expiryText('not a date', null, 'en')).toBe('Expiry unknown');
		expect(expiryText('not a date', NOW, 'en')).toBe('Expiry unknown');
	});

	it('reads in European Portuguese', () => {
		expect(expiryText(null, null, 'pt-PT')).toBe('Nunca expira');
		expect(expiryText(at(HOUR), NOW, 'pt-PT')).toBe('Expira em 1 hora');
		expect(expiryText(at(3 * DAY), NOW, 'pt-PT')).toBe('Expira em 3 dias');
	});
});
