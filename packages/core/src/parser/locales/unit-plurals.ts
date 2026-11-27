/**
 * Dishdown: the plural of each canonical unit, for display only.
 *
 * The parser maps "dentes" and "dente" to one canonical unit, which is right for
 * the grocery key and wrong on screen: a scaled line read "4 dente de alho".
 * These tables give the form to show for an amount above one.
 *
 * Every plural is spelled out. Nothing is inferred from a word's shape, for the
 * same reason inflect.ts spells out its endings. A unit with no entry (an
 * abbreviation such as "g", "c. sopa" or "tsp") is shown as it is.
 *
 * Kept apart from the locale vocabularies so the browser can import it without
 * the parse tables.
 */

/** English plurals: the base layer under every locale. */
const EN: Record<string, string> = {
	cup: "cups",
	piece: "pieces",
	can: "cans",
	jar: "jars",
	bag: "bags",
	box: "boxes",
	bottle: "bottles",
	pack: "packs",
	bunch: "bunches",
	head: "heads",
	clove: "cloves",
	slice: "slices",
	stick: "sticks",
	pinch: "pinches",
	dash: "dashes",
	sprig: "sprigs",
	stalk: "stalks",
	loaf: "loaves",
	dozen: "dozen",
};

const BY_LOCALE: Record<string, Record<string, string>> = {
	"pt-PT": {
		chávena: "chávenas",
		dente: "dentes",
		folha: "folhas",
		posta: "postas",
		lata: "latas",
		saqueta: "saquetas",
		ramo: "ramos",
		fio: "fios",
		pitada: "pitadas",
		copo: "copos",
		fatia: "fatias",
		pau: "paus",
		talo: "talos",
		cabeça: "cabeças",
		pacote: "pacotes",
		embalagem: "embalagens",
		frasco: "frascos",
		garrafa: "garrafas",
		caixa: "caixas",
		dúzia: "dúzias",
	},
};

/** The plural of a canonical unit, or the unit itself when it has none. */
export function pluralUnit(unit: string, locale: string): string {
	return BY_LOCALE[locale]?.[unit] ?? EN[unit] ?? unit;
}

/**
 * The unit form for an amount: the plural above one ("2 dentes", "1,5
 * chávenas"), the canonical form otherwise ("1 dente", "1/2 chávena"). For a
 * range, pass the upper bound. Compared after rounding to two decimals, so an
 * amount that displays as "1" stays singular.
 */
export function unitForAmount(unit: string, amount: number | null, locale: string): string {
	if (!unit || amount === null || !(Math.round(amount * 100) / 100 > 1)) return unit;
	return pluralUnit(unit, locale);
}
