import { describe, it, expect } from "vitest";
import { DEFAULT_SETTINGS } from "../../src/settings/settings-defaults";
import { ingredientParserOptions, parseIngredientLine } from "../../src/parser/ingredient-parse";
import { parsePantry } from "../../src/grocery/pantry";
import {
	coverageRatio,
	PANTRY_COVERAGE_FIELD,
	pantryCoverage,
	pantryNames,
	usesPantry,
	withoutPantryRules,
} from "../../src/suggester/pantry-coverage";
import { scoreCandidate, computePoolRanges, type CandidateMeta } from "../../src/suggester/score-recipes";
import { suggestRecipes } from "../../src/suggester/suggest-recipes";
import { buildInfoFacts, buildInfoTokens } from "../../src/suggester/result-info-line";
import { BUILTIN_MODES, BUILTIN_MODE_IDS, PANTRY_MODE_IDS } from "../../src/suggester/built-in-strategies";
import type { ScoringRule, SuggesterMode } from "../../src/suggester/strategy-types";

const SETTINGS = { ...DEFAULT_SETTINGS, recipeLocale: "pt-PT" };
const pt = ingredientParserOptions(SETTINGS);
const lines = (texts: string[]) => texts.map((t) => parseIngredientLine(t, pt));

const PANTRY_LF = "---\ntitle: x\n---\n# Despensa\n\n## Frigorífico\n- 2 cebolas\n- Alho\n- 500 g de grão-de-bico\n";
const PANTRY_CRLF = PANTRY_LF.replace(/\n/g, "\r\n");

const recipe = lines([
	"2 cebolas picadas",
	"3 dentes de alho",
	"400 g de grão-de-bico",
	"200 ml de leite de coco",
	"Sal q.b.",
	"2 c. sopa de azeite",
	"Coentros q.b.",
]);

describe("pantryCoverage", () => {
	for (const [label, text] of [["LF", PANTRY_LF], ["CRLF", PANTRY_CRLF]] as const) {
		it(`counts covered lines over non-staple lines (${label} pantry)`, () => {
			const names = pantryNames(parsePantry(text, pt));
			// Counted: cebolas, alho, grão-de-bico, leite de coco. Staples: sal, azeite, coentros q.b.
			expect(pantryCoverage(recipe, names, "pt-PT")).toEqual({ covered: 3, counted: 4 });
		});
	}

	it("ignores amounts and units", () => {
		const names = pantryNames(parsePantry("- 1 kg de arroz\n", pt));
		expect(pantryCoverage(lines(["1 chávena de arroz"]), names, "pt-PT")).toEqual({ covered: 1, counted: 1 });
	});

	it("skips lines that do not parse to a name", () => {
		expect(pantryCoverage([null, ...lines(["1 cebola"])], new Set(), "pt-PT")).toEqual({ covered: 0, counted: 1 });
	});

	it("throws for an unknown locale", () => {
		expect(() => pantryCoverage(lines(["1 cebola"]), new Set(), "fr")).toThrow(/staples/);
	});
});

describe("coverageRatio", () => {
	it("is null with nothing counted", () => {
		expect(coverageRatio({ covered: 0, counted: 0 })).toBeNull();
		expect(coverageRatio(null)).toBeNull();
		expect(coverageRatio({ covered: 1, counted: 4 })).toBe(0.25);
	});
});

describe("scoring by pantry coverage", () => {
	const rules: ScoringRule[] = [{ field: PANTRY_COVERAGE_FIELD, direction: "favor-high" }];
	const c = (covered: number, counted: number): CandidateMeta => ({ frontmatter: {}, tags: [], pantry: { covered, counted } });

	it("scores the ratio as it is, not over the pool", () => {
		const pool = [c(1, 4), c(2, 4)];
		const ranges = computePoolRanges(pool, rules, {});
		expect(ranges).toEqual({});
		expect(scoreCandidate(pool[0]!, rules, {}, ranges)).toBe(0.25);
		expect(scoreCandidate(pool[1]!, rules, {}, ranges)).toBe(0.5);
	});

	it("scores a recipe with nothing counted as missing (neutral)", () => {
		expect(scoreCandidate(c(0, 0), rules, {}, {})).toBe(0.5);
		expect(scoreCandidate({ frontmatter: {}, tags: [] }, rules, {}, {})).toBe(0.5);
	});

	it("ranks the best-covered recipe first", () => {
		const mode: SuggesterMode = { id: "m", name: "m", filters: [], rules, isBuiltin: false, isDefault: false };
		const out = suggestRecipes(
			[
				{ item: "half", meta: c(1, 2) },
				{ item: "all", meta: c(3, 3) },
				{ item: "none", meta: c(0, 5) },
			],
			mode,
			{},
			3,
			{ random: () => 0 },
		);
		expect(out.map((r) => r.item)).toEqual(["all", "half", "none"]);
	});
});

describe("the pantry info fact", () => {
	const mode: SuggesterMode = {
		id: "m",
		name: "m",
		filters: [],
		rules: [{ field: PANTRY_COVERAGE_FIELD, direction: "favor-high" }],
		isBuiltin: false,
		isDefault: false,
	};

	it("gives covered and counted", () => {
		expect(buildInfoFacts({}, mode, SETTINGS, new Date(), { covered: 2, counted: 5 })).toEqual([
			{ kind: "pantry", covered: 2, counted: 5 },
		]);
		expect(buildInfoTokens({}, mode, SETTINGS)).toEqual([]);
	});

	it("is left out with nothing counted", () => {
		expect(buildInfoFacts({}, mode, SETTINGS, new Date(), { covered: 0, counted: 0 })).toEqual([]);
	});
});

describe("the Use what I have mode", () => {
	const shipped = BUILTIN_MODES.find((m) => m.id === BUILTIN_MODE_IDS.useWhatIHave)!;

	it("is a built-in, not default, with pantry coverage as its first rule", () => {
		expect(shipped.isBuiltin).toBe(true);
		expect(shipped.isDefault).toBe(false);
		expect(shipped.rules[0]).toEqual({ field: PANTRY_COVERAGE_FIELD, direction: "favor-high" });
		expect(PANTRY_MODE_IDS).toEqual([shipped.id]);
	});

	it("loses its pantry rule without the Pantry", () => {
		expect(usesPantry(shipped)).toBe(true);
		const off = withoutPantryRules(shipped);
		expect(usesPantry(off)).toBe(false);
		expect(off.rules).toEqual([{ field: "lastMade", direction: "favor-low" }]);
		const other = BUILTIN_MODES[0]!;
		expect(withoutPantryRules(other)).toBe(other);
	});
});
