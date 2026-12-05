import { describe, expect, it } from 'vitest';
import { densityOf, parseIngredientLine, ingredientJoiner, type AmountUnits, type IngredientParserOptions, type UnitSystem } from '@dishdown/core';
import {
	canStep,
	formatNumber,
	formatScaleLabel,
	formatScaleParam,
	parseScaleParam,
	scaledLineParts,
	stepScale,
	withScaleParam
} from './scale.ts';

const PT: IngredientParserOptions = { locale: 'pt-PT' };
const EN: IngredientParserOptions = { locale: 'en' };

function parts(raw: string, effective: number, options: IngredientParserOptions) {
	const parsed = parseIngredientLine(raw, options);
	const joiner = parsed ? ingredientJoiner(raw, parsed, options) : '';
	return scaledLineParts(parsed, effective, joiner, options.locale);
}

function unitParts(raw: string, effective: number, options: IngredientParserOptions, system: UnitSystem) {
	const parsed = parseIngredientLine(raw, options);
	const joiner = parsed ? ingredientJoiner(raw, parsed, options) : '';
	const units: AmountUnits = { system, density: parsed ? densityOf(parsed.name) : null };
	return scaledLineParts(parsed, effective, joiner, options.locale, units);
}

describe('scale query parameter', () => {
	it('parses valid values', () => {
		expect(parseScaleParam('2')).toBe(2);
		expect(parseScaleParam('0.5')).toBe(0.5);
		expect(parseScaleParam('1,5')).toBe(1.5);
		expect(parseScaleParam('1/2')).toBe(0.5);
		expect(parseScaleParam(' 3 ')).toBe(3);
		expect(parseScaleParam('.25')).toBe(0.25);
	});

	it('falls back to 1 for missing or malformed values', () => {
		for (const v of [null, undefined, '', 'abc', '-2', '0', '0/0', '1/0', '2x', 'NaN', 'Infinity', '1e3', '<script>']) {
			expect(parseScaleParam(v)).toBe(1);
		}
	});

	it('clamps to 0.1..20 and rounds to 3 decimals', () => {
		expect(parseScaleParam('0.01')).toBe(0.1);
		expect(parseScaleParam('500')).toBe(20);
		expect(parseScaleParam('1/3')).toBe(0.333);
	});

	it('formats back, leaving out scale 1', () => {
		expect(formatScaleParam(1)).toBeNull();
		expect(formatScaleParam(2)).toBe('2');
		expect(formatScaleParam(0.3333333)).toBe('0.333');
		const url = withScaleParam('http://x.test/recipes/a?foo=1#method', 2);
		expect(url.search).toBe('?foo=1&scale=2');
		expect(url.hash).toBe('#method');
		expect(withScaleParam(url, 1).search).toBe('?foo=1');
	});
});

describe('servings steps', () => {
	it('steps one serving of the displayed count', () => {
		expect(stepScale(1, 1, 4, 1)).toBe(1.25);
		expect(stepScale(1, -1, 4, 1)).toBe(0.75);
		expect(stepScale(0.25, -1, 4, 1)).toBe(0.25);
		expect(canStep(0.25, -1, 4, 1)).toBe(false);
		// 4 servings at x0.625 shows 2.5: + goes to 3, - goes to 2.
		expect(stepScale(0.625, 1, 4, 1)).toBe(0.75);
		expect(stepScale(0.625, -1, 4, 1)).toBe(0.5);
	});

	it('counts the note multiplier in the displayed servings', () => {
		// 4 servings with multiplier 2 shows 8; + shows 9 = 4 * 2 * 1.125.
		expect(stepScale(1, 1, 4, 2)).toBe(1.125);
	});

	it('moves along the ladder without a servings count', () => {
		expect(stepScale(1, 1, null, 1)).toBe(1.5);
		expect(stepScale(1, -1, null, 1)).toBe(0.75);
		expect(stepScale(1.25, 1, null, 1)).toBe(1.5);
		expect(stepScale(20, 1, null, 1)).toBe(20);
		expect(stepScale(0.1, -1, null, 1)).toBe(0.1);
	});

	it('formats numbers with the locale decimal separator', () => {
		expect(formatNumber(1.5, 'pt-PT')).toBe('1,5');
		expect(formatNumber(1.5, 'en')).toBe('1.5');
		expect(formatNumber(2.3333, 'en')).toBe('2.33');
		expect(formatScaleLabel(0.5, 'pt-PT')).toBe('×0,5');
	});
});

describe('scaled ingredient lines', () => {
	it('keeps the author line at an effective multiplier of 1 or without a quantity', () => {
		expect(parts('- *200 g* de farinha', 1, PT)).toBeNull();
		expect(parts('- Sal q.b.', 2, PT)).toBeNull();
		expect(scaledLineParts(null, 2, '', 'pt-PT')).toBeNull();
	});

	it('scales a second amount in the line (#1)', () => {
		expect(parts('- 6 ovos + 2 gemas', 2, PT)).toEqual({ amount: '12', rest: 'ovos + 4 gemas' });
		expect(parts('- 6 ovos e 2 gemas', 2, PT)).toEqual({ amount: '12', rest: 'ovos e 4 gemas' });
		expect(parts('- 2 eggs and 1 yolk', 3, EN)).toEqual({ amount: '6', rest: 'eggs and 3 yolk' });
		expect(parts('- batatas + 1 kg cenouras', 0.75, PT)?.rest).toBe('batatas + 0,75 kg cenouras');
		// No first amount: only the second one changes.
		expect(parts('- sal e 2 folhas de louro', 2, PT)).toEqual({ amount: '', rest: 'sal e 4 folhas de louro' });
		expect(parts('- sal e pimenta', 2, PT)).toBeNull();
	});

	it('splits the scaled amount from the rest, with the pt-PT joiner', () => {
		expect(parts('- *200 g* de farinha', 1.5, PT)).toEqual({ amount: '300 g', rest: 'de farinha' });
		expect(parts('- 2 dentes de alho (picados)', 2, PT)).toEqual({ amount: '4 dentes', rest: 'de alho (picados)' });
		expect(parts('- 2 dentes de alho', 0.5, PT)).toEqual({ amount: '1 dente', rest: 'de alho' });
		expect(parts('- 1 chávena de leite', 1.5, PT)).toEqual({ amount: '1 1/2 chávenas', rest: 'de leite' });
		expect(parts('- 1 cup sugar', 2, EN)).toEqual({ amount: '2 cups', rest: 'sugar' });
	});

	it('uses the pt-PT decimal comma for metric decimals', () => {
		expect(parts('- *1 kg* de batatas', 1.5, PT)?.amount).toBe('1,5 kg');
		expect(parts('- 1 kg potatoes', 1.5, EN)?.amount).toBe('1.5 kg');
	});

	it('shows a range with an en dash', () => {
		expect(parts('- 2-3 bananas', 2, EN)?.amount).toBe('4–6');
	});

	it('drops #tags from the display', () => {
		expect(parts('- 2 eggs #fridge', 2, EN)?.rest).not.toContain('#');
	});

	it('handles a CRLF source line like an LF one', () => {
		expect(parts('- *200 g* de farinha\r', 2, PT)).toEqual(parts('- *200 g* de farinha', 2, PT));
	});
});

describe('scaled ingredient lines in the device units (#130)', () => {
	it('shows a converted amount even at an effective multiplier of 1', () => {
		expect(unitParts('- 1 cup flour', 1, EN, 'metric')).toEqual({ amount: '125 g', rest: 'flour' });
		expect(unitParts('- *200 g* de farinha', 1, PT, 'us')).toEqual({ amount: '1 1/2 chávenas', rest: 'de farinha' });
	});

	it('converts after scaling', () => {
		expect(unitParts('- 1 cup flour', 2, EN, 'metric')).toEqual({ amount: '250 g', rest: 'flour' });
	});

	it('keeps the author line as written, or at 1x when nothing converts', () => {
		expect(unitParts('- 1 cup flour', 1, EN, 'as-written')).toBeNull();
		expect(unitParts('- 2 tbsp flour', 1, EN, 'metric')).toBeNull();
		expect(unitParts('- 2 tbsp flour', 1, EN, 'us')).toBeNull();
	});

	it('is the same as before without units', () => {
		const parsed = parseIngredientLine('- 1 cup flour', EN);
		expect(scaledLineParts(parsed, 2, '', 'en')).toEqual(scaledLineParts(parsed, 2, '', 'en', { system: 'as-written', density: null }));
	});
});
