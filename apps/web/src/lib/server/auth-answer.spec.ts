import { describe, expect, it } from 'vitest';
import { messagesFor } from '#lib/i18n/index.ts';
import { authAnswer } from './auth-answer.ts';

describe('authAnswer', () => {
	it('answers a challenge with 401, a Basic challenge and the text of the language', async () => {
		const res = authAnswer({ kind: 'challenge' }, 'pt-PT');
		expect(res?.status).toBe(401);
		expect(res?.headers.get('www-authenticate')).toBe('Basic realm="Dishdown", charset="UTF-8"');
		expect(res?.headers.get('content-type')).toBe('text/plain; charset=utf-8');
		expect(res?.headers.get('cache-control')).toBe('no-store');
		expect(res?.headers.get('content-language')).toBe('pt-PT');
		expect(await res?.text()).toBe(messagesFor('pt-PT').auth.signIn);
	});

	it('answers each refusal with 403 and its text', async () => {
		for (const lang of ['en', 'pt-PT'] as const) {
			const m = messagesFor(lang).auth;
			const proxy = authAnswer({ kind: 'forbidden', reason: 'notThroughProxy' }, lang);
			expect(proxy?.status).toBe(403);
			expect(proxy?.headers.get('content-language')).toBe(lang);
			expect(await proxy?.text()).toBe(m.notThroughProxy);
			expect(await authAnswer({ kind: 'forbidden', reason: 'noUser' }, lang)?.text()).toBe(m.noUser);
		}
	});

	it('has a different text in each language', () => {
		const en = messagesFor('en').auth;
		const pt = messagesFor('pt-PT').auth;
		expect(en.signIn).toBe('Sign in to use Dishdown.');
		for (const key of ['signIn', 'notThroughProxy', 'noUser'] as const) expect(pt[key]).not.toBe(en[key]);
	});
});
