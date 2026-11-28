import { describe, expect, it } from 'vitest';
import type { InfoFact } from '@dishdown/core';
import { factsLine } from './suggest-facts.ts';
import en from '#lib/i18n/messages/en.ts';
import pt from '#lib/i18n/messages/pt-PT.ts';

const min = (n: number) => `${n} min`;

describe('factsLine', () => {
	it('phrases each fact in the reader language', () => {
		const facts: InfoFact[] = [
			{ kind: 'lastMade', days: 12 },
			{ kind: 'favorite' },
			{ kind: 'cookedCount', count: 1 },
			{ kind: 'prepTime', minutes: 10 }
		];
		expect(factsLine(facts, pt.suggest.facts, min)).toBe('Feita há 12 dias · Favorita · Feita 1 vez · Preparação 10 min');
		expect(factsLine(facts, en.suggest.facts, min)).toBe('Last made 12 days ago · Favorite · Made 1 time · Prep 10 min');
	});

	it('leaves out "never cooked" next to "never made"', () => {
		const facts: InfoFact[] = [
			{ kind: 'lastMade', days: null },
			{ kind: 'cookedCount', count: 0 }
		];
		expect(factsLine(facts, pt.suggest.facts, min)).toBe('Nunca feita');
	});

	it('keeps "never cooked" when the recipe has a last date', () => {
		const facts: InfoFact[] = [
			{ kind: 'lastMade', days: 1 },
			{ kind: 'cookedCount', count: 0 }
		];
		expect(factsLine(facts, en.suggest.facts, min)).toBe('Made yesterday · Never cooked');
	});

	it('reads today and a future date as today, and keeps a generic field as written', () => {
		expect(factsLine([{ kind: 'lastMade', days: 0 }], en.suggest.facts, min)).toBe('Made today');
		expect(factsLine([{ kind: 'lastMade', days: -3 }], en.suggest.facts, min)).toBe('Made today');
		expect(factsLine([{ kind: 'field', field: 'rating', value: '4' }], pt.suggest.facts, min)).toBe('rating: 4');
	});
});
