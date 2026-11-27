import { describe, expect, it } from 'vitest';
import { CodedError, ERROR_CODES, parseErrorBody } from '#lib/error-codes.ts';
import { MESSAGES } from '#lib/i18n/index.ts';
import { LANGUAGES } from '#lib/i18n/languages.ts';
import { ListRequestError } from './grocery-client.ts';
import { errorText } from './error-text.ts';

describe('errorText', () => {
	it('shows the text of a known code in the language asked for', () => {
		const body = { message: 'Recipe not found.', code: 'recipeNotFound' };
		expect(errorText('en', body)).toBe('Recipe not found.');
		expect(errorText('pt-PT', body)).toBe('Receita não encontrada.');
	});

	it('fills params into the text', () => {
		const body = { message: 'The photo is larger than 496 KB.', code: 'uploadTooLarge', params: { what: 'photo', kb: 496 } };
		expect(errorText('en', body)).toBe('The photo is larger than 496 KB.');
		expect(errorText('pt-PT', body)).toBe('A fotografia tem mais de 496 KB.');
		expect(errorText('pt-PT', { ...body, params: { what: 'image', kb: 496 } })).toBe('A imagem tem mais de 496 KB.');
	});

	it('reads the code of a thrown client error', () => {
		expect(errorText('pt-PT', new ListRequestError('The server refused the change (HTTP 502).', 502, 'refused', { status: 502 }))).toBe(
			'O servidor recusou a alteração (HTTP 502).'
		);
		expect(errorText('pt-PT', new CodedError('cannotResize', 'This browser cannot resize images.'))).toBe(
			'Este navegador não consegue redimensionar imagens.'
		);
	});

	it('shows the message when the code is unknown or missing', () => {
		expect(errorText('pt-PT', { message: 'From a newer server.', code: 'somethingNew' })).toBe('From a newer server.');
		expect(errorText('pt-PT', new Error('Plain English.'))).toBe('Plain English.');
		expect(errorText('pt-PT', 'A string')).toBe('A string');
	});

	it('shows the message when a code that needs params has none', () => {
		expect(errorText('pt-PT', { message: 'The site answered 404.', code: 'fetchStatus' })).toBe('The site answered 404.');
	});

	it('shows a generic text when there is no message', () => {
		expect(errorText('en', null)).toBe('Something went wrong');
		expect(errorText('pt-PT', { message: '' })).toBe('Ocorreu um erro');
		expect(errorText('pt-PT', new Error(''))).toBe('Ocorreu um erro');
	});

	it('has a text for every code in every language', () => {
		for (const lang of LANGUAGES) expect(Object.keys(MESSAGES[lang].errors).sort(), lang).toEqual([...ERROR_CODES].sort());
	});
});

describe('parseErrorBody', () => {
	it('keeps the message, a known code and plain params', () => {
		expect(parseErrorBody({ status: 409, message: 'x', code: 'conflict', params: { a: 1, b: 'two', c: {} } })).toEqual({
			message: 'x',
			code: 'conflict',
			params: { a: 1, b: 'two' }
		});
	});

	it('drops an unknown code and refuses a body without a message', () => {
		expect(parseErrorBody({ message: 'x', code: 'nope' })).toEqual({ message: 'x' });
		expect(parseErrorBody({ code: 'conflict' })).toBeNull();
		expect(parseErrorBody('x')).toBeNull();
	});
});
