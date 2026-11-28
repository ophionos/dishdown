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
	neverCooked: string;
	madeTimes: (n: number) => string;
	prep: (time: string) => string;
	cook: (time: string) => string;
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
			return fact.count === 0 ? texts.neverCooked : texts.madeTimes(fact.count);
		case 'field':
			return `${fact.field}: ${fact.value}`;
		case 'prepTime':
			return texts.prep(minutes(fact.minutes));
		case 'cookTime':
			return texts.cook(minutes(fact.minutes));
	}
}

/**
 * The facts joined with " · ". "Never cooked" is left out next to "Never made":
 * the two say the same thing (UX pass, 2026-11-28).
 */
export function factsLine(facts: readonly InfoFact[], texts: FactTexts, minutes: (n: number) => string): string {
	const neverMade = facts.some((f) => f.kind === 'lastMade' && f.days === null);
	return facts
		.filter((f) => !(neverMade && f.kind === 'cookedCount' && f.count === 0))
		.map((f) => factText(f, texts, minutes))
		.join(' · ');
}
