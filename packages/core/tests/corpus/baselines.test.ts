// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Corpus audit: runs the shipped ingredient parser over the local copy of the
 * real pt-PT recipe corpus and checks the parser baselines in DESIGN.md §12.
 * Ported from the plugin's tests/parser/vault-audit.local.test.ts.
 *
 * The corpus lives in ROOT/fixtures/corpus/, which is gitignored (personal
 * data). Copy it from the plugin's scratch vault, never from the live vault.
 * When the folder is absent (CI), the suite skips with a visible warning.
 *
 * Run it alone, with its report visible: `npm run baselines`.
 *
 * Every step calls the shipped core functions. In the plugin, a harness with
 * its own `---` split regex silently skipped all 26 CRLF recipes and reported
 * numbers over 41 files while claiming 67.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ingredientParserOptions, parseIngredientLine } from "../../src/parser/ingredient-parse";
import { ingredientKey } from "../../src/parser/ingredient-clean";
import { stripFrontmatter } from "../../src/parser/recipe-frontmatter-strip";
import { splitBodyAroundIngredients } from "../../src/parser/recipe-ingredient-groups";
import { DEFAULT_SETTINGS } from "../../src/settings/settings-defaults";
import { categorize, categoryTable } from "../../src/grocery/category-match";

const CORPUS = fileURLToPath(new URL("../../../../fixtures/corpus/", import.meta.url));
const present = existsSync(CORPUS);

if (!present) {
	const message =
		`baselines: SKIPPED, no corpus at ${CORPUS}. Copy the .md files from the ` +
		`plugin's scratch vault (DESIGN.md §12) to measure the parser baselines.`;
	console.warn(message);
	// Vitest 5's default reporter (the one `npm test` and CI use) hides console
	// output of tests that do not fail, so the warning above shows only with
	// --reporter=verbose. A direct write to stderr shows under every reporter.
	process.stderr.write(`${message}\n`);
}

// The plugin's defaults with the pt-PT locale, the same options the app builds
// from its settings. Equivalent to the plugin harness's { locale: "pt-PT" }:
// filler "of", no custom synonyms, names lowercased.
const SETTINGS = { ...DEFAULT_SETTINGS, recipeLocale: "pt-PT" };

// Corpus the absolute ratchets below were measured against. In the plugin:
// 677 lines (re-measured 2026-08-09). Re-measured on the Dishdown port
// 2026-11-09 over the same 71-file scratch-vault copy: still 677 lines, from
// 70 files. The 71st uses "## Ingredientes", which the "Ingredients" heading
// setting does not find; the plugin harness skipped it the same way.
// Update this whenever the numbers are re-measured.
const CORPUS_LINES = 677;

// Keys the pt-PT category table leaves in "Outros". Measured 2026-11-09 with
// the first pt-PT table: 1 of 364 ("para o molho", a sub-heading written as an
// ingredient). The English-only plugin table left 326 of 364, most of the
// rest wrong. A low count is not correctness: review the category list too.
// 2026-11-27: plain water left Bebidas (tap water is not shopping), which added
// six "água" keys (one per unit). 7 of 364: "para o molho" and the six waters.
const OTHER_KEYS_MAX = 7;

// Was a bespoke `---`-splitting regex in the plugin, which silently returned
// zero lines for the 26 CRLF files. This calls the same function the app calls,
// so the harness cannot drift from shipped behaviour.
function ingredientLines(body: string): string[] {
	const { groups } = splitBodyAroundIngredients(stripFrontmatter(body), SETTINGS.ingredientsHeading);
	return groups.flatMap((g) => g.lines);
}

describe.skipIf(!present)("pt-PT corpus parse baselines (DESIGN.md §12)", () => {
	it("reports coverage over the real recipe collection", () => {
		// Top level only, as the plugin harness read it.
		const files = readdirSync(CORPUS).filter((f) => f.endsWith(".md"));
		const lines: string[] = [];
		let crlfFiles = 0;
		let measuredFiles = 0;
		let measuredCrlfFiles = 0;
		const emptyFiles: string[] = [];
		for (const file of files) {
			const text = readFileSync(join(CORPUS, file), "utf8");
			const crlf = text.includes("\r\n");
			if (crlf) crlfFiles++;
			const found = ingredientLines(text);
			// A file that yields no line is not measured. Count it apart, so the
			// report never claims more files than it measured (the CRLF trap).
			if (found.length === 0) {
				emptyFiles.push(file);
			} else {
				measuredFiles++;
				if (crlf) measuredCrlfFiles++;
			}
			lines.push(...found);
		}

		// Explicit arrow, not a bare reference: map passes the index as the second
		// argument, which once silently became the unit table and yielded zero units.
		const options = ingredientParserOptions(SETTINGS);
		const parsed = lines.map((l) => parseIngredientLine(l, options)).filter((p) => p !== null);
		const withQty = parsed.filter((p) => p.quantity !== null);
		const withUnit = parsed.filter((p) => p.unit !== "");
		const keys = new Set(parsed.map((p) => ingredientKey(p.name, p.unit)));

		const units = new Map<string, number>();
		for (const p of withUnit) units.set(p.unit, (units.get(p.unit) ?? 0) + 1);
		const histogram = [...units.entries()]
			.sort((a, b) => b[1] - a[1])
			.map(([u, n]) => `${u}=${n}`)
			.join(" ");

		// Grocery categories (DESIGN.md §11 step 4): one name per distinct key, the
		// name the list would show, through the shipped categorize.
		const keyNames = new Map<string, string>();
		for (const p of parsed) {
			const k = ingredientKey(p.name, p.unit);
			if (!keyNames.has(k)) keyNames.set(k, p.name);
		}
		const other = categoryTable(SETTINGS.recipeLocale).other;
		const categories = new Map<string, number>();
		const otherNames: string[] = [];
		for (const name of keyNames.values()) {
			const c = categorize(name, { locale: SETTINGS.recipeLocale });
			categories.set(c, (categories.get(c) ?? 0) + 1);
			if (c === other) otherNames.push(name);
		}
		const otherKeys = categories.get(other) ?? 0;
		const categoryHistogram = [...categories.entries()]
			.sort((a, b) => b[1] - a[1])
			.map(([c, n]) => `${c}=${n}`)
			.join(" | ");

		const cupLines = units.get("cup") ?? 0;
		const qbLines = units.get("q.b.") ?? 0;
		const density = keys.size / lines.length;
		const pct = (n: number) => ((100 * n) / lines.length).toFixed(1);
		console.info(
			[
				`corpus           : ${CORPUS}`,
				`files            : ${files.length} (${crlfFiles} CRLF)`,
				`files measured   : ${measuredFiles} (${measuredCrlfFiles} CRLF)`,
				`files no lines   : ${emptyFiles.length > 0 ? emptyFiles.join(" | ") : "none"}`,
				`ingredient lines : ${lines.length}`,
				`quantity found   : ${withQty.length} (${pct(withQty.length)}%)`,
				`unit found       : ${withUnit.length} (${pct(withUnit.length)}%)`,
				`unit = cup       : ${cupLines}`,
				`unit = q.b.      : ${qbLines}`,
				`distinct keys    : ${keys.size}`,
				`keys per line    : ${density.toFixed(3)}`,
				`units            : ${histogram}`,
				`keys in ${other}   : ${otherKeys} of ${keyNames.size}`,
				`  ${otherNames.sort().join(" | ")}`,
				`categories       : ${categoryHistogram}`,
			].join("\n"),
		);

		// Guard against a harness that reads nothing: the CRLF trap made the
		// plugin's old harness report over 41 of 67 files without failing.
		expect(files.length).toBeGreaterThan(0);
		// The direct guard against the plugin bug, where every CRLF file silently
		// yielded nothing. One CRLF recipe may legitimately lack the heading (an LF
		// one already uses "## Ingredientes"), so this fails only when CRLF files
		// are empty at a higher rate than LF files, which is the signature of the
		// line-ending trap rather than of an odd recipe.
		const emptyCrlf = crlfFiles - measuredCrlfFiles;
		const lfFiles = files.length - crlfFiles;
		const emptyLf = emptyFiles.length - emptyCrlf;
		if (crlfFiles > 0) {
			expect(measuredCrlfFiles, "every CRLF file yielded zero lines").toBeGreaterThan(0);
			const crlfEmptyShare = emptyCrlf / crlfFiles;
			const lfEmptyShare = lfFiles > 0 ? emptyLf / lfFiles : 0;
			// One empty CRLF file is tolerated on its own; beyond that the share must
			// not exceed the LF share.
			if (emptyCrlf > 1) {
				expect(crlfEmptyShare, `CRLF files empty: ${emptyCrlf}/${crlfFiles}`).toBeLessThanOrEqual(lfEmptyShare);
			}
		}
		expect(lines.length).toBeGreaterThan(0);

		// Absolute counts are only comparable at a fixed corpus size. A size
		// change is not a defect, so it warns rather than fails, but the counts
		// below stop meaning anything until they are re-measured.
		if (lines.length !== CORPUS_LINES) {
			const drift =
				`baselines: corpus is ${lines.length} lines, baselines were taken at ${CORPUS_LINES}. ` +
				`Re-measure before trusting the assertions below.`;
			console.warn(drift);
			// The default reporter hides console output of a passing test; see the
			// skip message above.
			process.stderr.write(`${drift}\n`);
		}

		// The §12 ratchets. Cups must stay at zero: "c. sopa" once resolved to the
		// English "c" => cup. "q.b." must stay at zero too: it was both a unit and
		// a qualifier, so "sal q.b." and "q.b. de sal" keyed apart.
		expect(withQty.length).toBeGreaterThanOrEqual(510);
		expect(withUnit.length).toBeGreaterThanOrEqual(376);
		expect(cupLines).toBe(0);
		expect(qbLines).toBe(0);
		// Lower is better: more spellings merged onto one grocery key.
		expect(keys.size).toBeLessThanOrEqual(365);
		// Density survives corpus growth; headroom above the 0.539 measurement.
		expect(density).toBeLessThanOrEqual(0.55);
		// Grocery categories. Before the pt-PT table: 326 of 364 keys in "Other".
		expect(otherKeys).toBeLessThanOrEqual(OTHER_KEYS_MAX);
	});
});
