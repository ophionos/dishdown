// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Reads the user's unit mappings (upstream's `ingredientUnitSynonyms`,
 * "alias, alias -> unit" per line) as a plain layer, so the vocabulary can put
 * them above the locale and English tables instead of merging into English.
 */

/**
 * Same line rules as upstream's compileUnitSynonyms: first arrow only, aliases
 * split on commas, an empty canonical consumes the alias and contributes no
 * unit. Not reused directly because that function returns the English table
 * merged in, which would put English above the locale.
 */
export function parseUnitMappings(text: string): Record<string, string> {
	const forms: Record<string, string> = {};
	for (const line of text.split("\n")) {
		const arrow = line.indexOf("->");
		if (arrow === -1) continue;
		const canonical = line.slice(arrow + 2).trim().normalize("NFC");
		for (const alias of line.slice(0, arrow).split(",").map((a) => a.trim()).filter(Boolean)) {
			forms[alias] = canonical;
		}
	}
	return forms;
}
