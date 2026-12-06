/**
 * The info line under a suggestion, in the reader's language. The server sends
 * the facts as data (core's `buildInfoFacts`); this module phrases them.
 */
import type { InfoFact } from '@dishdown/core';

export interface FactTexts {
	neverMade: string;
	madeToday: string;
	madeYesterday: string;
	madeDaysAgo: (n: number) => string;
	favorite: string;
	madeTimes: (n: number) => string;
	prep: (time: string) => string;
	cook: (time: string) => string;
	pantry: (covered: number, counted: number) => string;
}

function factText(fact: InfoFact, texts: FactTexts, minutes: (n: number) => string): string {
	switch (fact.kind) {
		case 'lastMade':
			if (fact.days === null) return texts.neverMade;
			// A date in the future (a typo in a note) reads as today.
			if (fact.days <= 0) return texts.madeToday;
			if (fact.days === 1) return texts.madeYesterday;
			return texts.madeDaysAgo(fact.days);
		case 'favorite':
			return texts.favorite;
		case 'cookedCount':
			// A count of 0 is also a missing count: one wording for "never" (#94).
			return fact.count === 0 ? texts.neverMade : texts.madeTimes(fact.count);
		case 'field':
			return `${fact.field}: ${fact.value}`;
		case 'prepTime':
			return texts.prep(minutes(fact.minutes));
		case 'cookTime':
			return texts.cook(minutes(fact.minutes));
		case 'pantry':
			return texts.pantry(fact.covered, fact.counted);
	}
}

/**
 * The facts joined with " · ". A count of 0 is left out next to any last-made
 * fact: next to "Never made" it says the same thing (UX pass, 2026-11-28), and
 * next to a date it is a missing count, not a fact (#94).
 */
export function factsLine(facts: readonly InfoFact[], texts: FactTexts, minutes: (n: number) => string): string {
	const hasLastMade = facts.some((f) => f.kind === 'lastMade');
	return facts
		.filter((f) => !(hasLastMade && f.kind === 'cookedCount' && f.count === 0))
		.map((f) => factText(f, texts, minutes))
		.join(' · ');
}
