/**
 * English qualifiers: size, preparation and serving words moved from the name
 * into the note, so "salt, to taste" and "salt" are one grocery line. Used only
 * for the English locale; other locales do not inherit these words.
 *
 * Deliberately absent: "chopped" ("chopped tomatoes" is a canned product, not
 * fresh tomatoes), "fresh", "dried", "ground" and every variety word (red, baby,
 * brown), which change what you buy. Ask of each new word "does this change what
 * goes in the basket?" (DESIGN.md, the qualifier rules).
 */
export const EN_QUALIFIERS: readonly string[] = [
	// to taste and serving
	"to taste", "to serve", "for serving", "as needed",
	// size
	"small", "medium", "large",
	// preparation
	"minced", "grated", "sliced", "diced", "finely",
];
