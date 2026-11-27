import type { Language } from './languages.ts';

const RULES = new Map<Language, Intl.PluralRules>();

/** `one` or `other` by the plural rules of the language (pt-PT: only 1 is "one"). */
export function plural(lang: Language, n: number, forms: { one: string; other: string }): string {
	let rules = RULES.get(lang);
	if (!rules) {
		rules = new Intl.PluralRules(lang);
		RULES.set(lang, rules);
	}
	return rules.select(n) === 'one' ? forms.one : forms.other;
}
