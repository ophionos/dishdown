/**
 * The 401 and 403 answers of `handle`, in the request's language (the cookie,
 * else `DISHDOWN_LANGUAGE`: the rule of the pages). Plain text, never stored.
 */
import { messagesFor } from '#lib/i18n/index.ts';
import type { Language } from '#lib/i18n/languages.ts';
import type { AuthResult } from './auth.ts';

export function authAnswer(result: Exclude<AuthResult, { kind: 'user' }>, language: Language): Response {
	const m = messagesFor(language).auth;
	const headers: Record<string, string> = {
		'content-type': 'text/plain; charset=utf-8',
		'cache-control': 'no-store',
		'content-language': language
	};
	if (result.kind === 'challenge') {
		return new Response(m.signIn, { status: 401, headers: { ...headers, 'www-authenticate': 'Basic realm="Dishdown", charset="UTF-8"' } });
	}
	return new Response(m[result.reason], { status: 403, headers });
}
