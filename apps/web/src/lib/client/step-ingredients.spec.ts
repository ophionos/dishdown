import { describe, expect, it } from 'vitest';
import { ingredientsForStep, stepText } from './step-ingredients.ts';

describe('stepText', () => {
	it('strips tags, decodes entities and collapses whitespace', () => {
		expect(stepText('<p>Mix <strong>salt</strong> &amp; pepper,\n  then &quot;rest&quot; &lt;5&gt;&nbsp;min&#39;s</p>')).toBe(
			'Mix salt & pepper, then "rest" <5> min\'s'
		);
	});

	it('keeps the text of a timer button', () => {
		expect(stepText('Cook <button class="dd-duration">5 minutes</button>.')).toBe('Cook 5 minutes .');
	});

	it('keeps the words of two blocks apart', () => {
		expect(stepText('<ul><li>sal</li><li>alho</li></ul>')).toBe('sal alho');
	});

	it('gives an empty string for empty html', () => {
		expect(stepText('')).toBe('');
	});
});

describe('ingredientsForStep', () => {
	it('finds the ingredients a pt-PT step mentions, in input order', () => {
		const step = 'Aqueça o azeite e aloure a cebola e o alho durante 5 minutos.';
		expect(ingredientsForStep(step, ['cebola', 'alho', 'azeite', 'tomate pelado'])).toEqual([0, 1, 2]);
	});

	it('matches singular and plural both ways', () => {
		expect(ingredientsForStep('Parta um ovo', ['ovos'])).toEqual([0]);
		expect(ingredientsForStep('Bata os ovos', ['ovo'])).toEqual([0]);
		expect(ingredientsForStep('Cut the tomatoes', ['tomato'])).toEqual([0]);
	});

	it('matches a plural in -es against a singular in -e', () => {
		expect(ingredientsForStep('Corte os tomates', ['tomate'])).toEqual([0]);
		expect(ingredientsForStep('Corte o tomate', ['tomates'])).toEqual([0]);
	});

	it('ignores accents on both sides', () => {
		expect(ingredientsForStep('Junte a agua', ['água a ferver'])).toEqual([0]);
		expect(ingredientsForStep('Junte a água', ['agua'])).toEqual([0]);
	});

	it('matches English names', () => {
		expect(ingredientsForStep('Whisk the eggs and sugar', ['egg', 'caster sugar', 'flour'])).toEqual([0, 1]);
	});

	it('does not match on stopwords or short words', () => {
		expect(ingredientsForStep('Tempere com sal de mesa', ['pimenta de cayena', 'pão com queijo'])).toEqual([]);
		expect(ingredientsForStep('Add the oil', ['oil of olive'])).toEqual([0]);
		expect(ingredientsForStep('Mix with the flour', ['salt with pepper'])).toEqual([]);
	});

	it('never matches a null or empty name', () => {
		expect(ingredientsForStep('Add the eggs', [null, 'eggs', ''])).toEqual([1]);
	});

	it('matches whole words only', () => {
		expect(ingredientsForStep('Use the arrozal', ['arroz'])).toEqual([]);
	});
});
