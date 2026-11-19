/**
 * Per-site import rules (DESIGN.md §11 step 6, **Decided**). The first block
 * runs on hand-made pages in `fixtures/` that copy only each site's markup,
 * with invented text, in every run. The second runs on saved real pages in
 * the root `fixtures/pages/` (gitignored: other people's content) and skips
 * with a warning without them. Both call the shipped `extractWithSiteRule`.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, ingredientParserOptions, parseIngredientLine, type ExtractedRecipe } from '@dishdown/core';
import { extractWithSiteRule, joinNameAndAmount, siteRuleFor } from './site-rules.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}.html`, import.meta.url), 'utf8');

const items = (groups: ExtractedRecipe['ingredientGroups']): string[] => groups.flatMap((g) => g.items);

/** The rule's result for the page with LF line endings, checked equal for CRLF. */
function read(name: string, url: string): ExtractedRecipe {
	const lf = fixture(name).replace(/\r\n/g, '\n');
	const recipe = extractWithSiteRule(lf, url);
	expect(recipe).not.toBeNull();
	expect(extractWithSiteRule(lf.replace(/\n/g, '\r\n'), url)).toEqual(recipe);
	return recipe!;
}

describe('siteRuleFor', () => {
	it('matches the host and its subdomains, never a substring', () => {
		expect(siteRuleFor('https://www.pescanova.pt/receitas/x')?.host).toBe('pescanova.pt');
		expect(siteRuleFor('https://pescanova.pt/receitas/x')?.host).toBe('pescanova.pt');
		expect(siteRuleFor('https://WWW.Milaneza.PT/receitas/x')?.host).toBe('milaneza.pt');
		expect(siteRuleFor('https://alimentacaosaudavel.dgs.pt/receitas/x/')?.host).toBe('alimentacaosaudavel.dgs.pt');
		expect(siteRuleFor('https://dgs.pt/receitas/x/')).toBeNull();
		expect(siteRuleFor('https://pescanova.pt.example.com/')).toBeNull();
		expect(siteRuleFor('https://notpescanova.pt/')).toBeNull();
		expect(siteRuleFor('not a url')).toBeNull();
	});

	it('takes the first address that has a rule', () => {
		expect(siteRuleFor('https://short.link/abc', 'https://www.dieta3passos.pt/receita/x')?.host).toBe('dieta3passos.pt');
	});

	it('finds the easyslim rule on the new host and the old one', () => {
		expect(siteRuleFor('https://www.nutricaoeasyslim.com/receitas/mini-quiches/')?.host).toBe('nutricaoeasyslim.com');
		expect(siteRuleFor('https://www.dietaeasyslim.com/receitas/mini-quiches/')?.host).toBe('dietaeasyslim.com');
	});

	it('runs only the pescanova rule before the schema.org reader', () => {
		expect(siteRuleFor('https://www.pescanova.pt/')?.beforeSchema).toBe(true);
		for (const url of ['https://www.dietaeasyslim.com/', 'https://alimentacaosaudavel.dgs.pt/', 'https://www.dieta3passos.pt/', 'https://milaneza.pt/']) {
			expect(siteRuleFor(url)?.beforeSchema).toBe(false);
		}
	});
});

describe('extractWithSiteRule on hand-made pages', () => {
	it('pescanova: microdata without bullets, list steps, the introduction as description', () => {
		const r = read('pescanova', 'https://www.pescanova.pt/receitas/peixe');
		expect(r.title).toBe('Peixe de teste no forno');
		expect(r.heroImage).toBe('/content/img/peixe_teste.jpg');
		expect(r.servings).toBe('2 Pessoas');
		expect(r.totalTime).toBe(30);
		expect(items(r.ingredientGroups)).toEqual(['2 postas de peixe de teste', '1 limão', 'Azeite q.b.']);
		expect(items(r.instructionGroups)).toEqual(['Temperar: Regar o peixe com o sumo do limão.', 'Assar: Levar ao forno durante 20 minutos.']);
		expect(r.description).toBe('Um peixe simples para um jantar de teste.');
		expect(r.sourceUrl).toBe('https://www.pescanova.pt/receitas/peixe');
	});

	it('pescanova: numbered paragraph steps lose their number', () => {
		const html = fixture('pescanova').replace(
			/<div class="details" itemprop="recipeInstructions">[\s\S]*?<\/div>/,
			'<div class="details" itemprop="recipeInstructions"><p>1. Regar o peixe.</p> <p>2. Levar ao forno.</p></div>'
		);
		const r = extractWithSiteRule(html, 'https://www.pescanova.pt/receitas/peixe')!;
		expect(items(r.instructionGroups)).toEqual(['Regar o peixe.', 'Levar ao forno.']);
		expect(r.description).toBe('');
	});

	it('easyslim: facts, named groups and the per-dose nutrition with decimal commas', () => {
		const r = read('easyslim', 'https://www.dietaeasyslim.com/receitas/legumes/');
		expect(r.title).toBe('Legumes de teste');
		expect(r.servings).toBe('2 pessoas');
		expect(r.prepTime).toBe(25);
		expect([r.calories, r.protein, r.fat, r.carbs]).toEqual([150, 13, 7, 9]);
		expect(r.ingredientGroups).toEqual([
			{ name: null, items: ['200 g de cenoura', '1 c. de sopa de azeite'] },
			{ name: 'Para o molho', items: ['1 iogurte natural'] }
		]);
		expect(items(r.instructionGroups)).toEqual(['Corte a cenoura em palitos.', 'Asse durante 20 minutos.', 'Sirva com o molho.']);
		// No image of its own: the share image.
		expect(r.heroImage).toBe('https://www.example.test/uploads/legumes-teste.png');
	});

	it('dgs: only the own text of each unclosed <li>, steps up to "Truques e dicas", notes after', () => {
		const r = read('dgs', 'https://alimentacaosaudavel.dgs.pt/receitas/sopa/');
		expect(r.title).toBe('Sopa de teste');
		expect(r.servings).toBe('4 Pessoas');
		expect(r.totalTime).toBe(40);
		expect(r.heroImage).toBe('https://example.test/uploads/sopa.jpg');
		expect(items(r.ingredientGroups)).toEqual(['1 l Água', '200g Cenoura', '80g Cebola', '1 colher de sopa (10g) Azeite', 'q.b. Pimenta']);
		expect(items(r.instructionGroups)).toEqual(['Leve a água ao lume com a cebola.', 'Junte a cenoura e deixe cozer 20 minutos.', 'Triture e sirva.']);
		expect(r.notesGroups).toEqual([{ name: null, items: ['A cenoura pode ser trocada por abóbora.'] }]);
	});

	it('dgs: an item that holds the later items (a parser that nests them) gives one line each', () => {
		const nested = '<h1>X</h1><ul class="list-ingredients"><li>200g Cenoura<ul><li>80g Cebola<ul><li>q.b. Pimenta</li></ul></li></ul></li></ul>';
		const r = extractWithSiteRule(nested, 'https://alimentacaosaudavel.dgs.pt/receitas/x/')!;
		expect(items(r.ingredientGroups)).toEqual(['200g Cenoura', '80g Cebola', 'q.b. Pimenta']);
	});

	it('dieta3passos: name and amount joined once, the nutrition step moved to the fields', () => {
		const r = read('dieta3passos', 'https://www.dieta3passos.pt/receita/peixe/peixe-de-teste');
		expect(r.title).toBe('Peixe de teste');
		expect(r.servings).toBe('2');
		expect(items(r.ingredientGroups)).toEqual(['300g Peixe branco', '2 unidades Tomate', 'Sal e pimenta A gosto']);
		expect(items(r.instructionGroups)).toEqual(['Tempere o peixe com sal e pimenta.', 'Coza o peixe com o tomate.']);
		expect([r.calories, r.protein, r.fat, r.carbs]).toEqual([210, 31, 8, 5]);
		expect(r.heroImage).toBe('https://www.example.test/uploads/peixe-teste.jpg');
	});

	it('milaneza: title, facts and photo from the second #hero, sections by heading text', () => {
		const r = read('milaneza', 'https://milaneza.pt/receitas/massa-de-teste');
		expect(r.title).toBe('Massa de teste com atum');
		expect(r.servings).toBe('2 pessoas');
		expect(r.totalTime).toBe(15);
		expect(r.heroImage).toBe('/recipe_images/massa-de-teste_large.jpg');
		expect(items(r.ingredientGroups)).toEqual(['250 g de massa de teste', '1 lata de atum', 'Sal q.b.']);
		expect(items(r.instructionGroups)).toEqual(['Cozer a massa em água com sal.', 'Escorrer e envolver com o atum.']);
	});

	it('answers null for an unknown host, and for a page without ingredients or steps', () => {
		expect(extractWithSiteRule(fixture('milaneza'), 'https://blog.example.com/x')).toBeNull();
		expect(extractWithSiteRule('<div id="hero"><p>T</p></div><div id="recipe"></div>', 'https://milaneza.pt/x')).toBeNull();
		expect(extractWithSiteRule('<html></html>', 'https://www.pescanova.pt/x')).toBeNull();
	});
});

describe('joinNameAndAmount', () => {
	it('puts a numeric amount first and an amount in words after the name', () => {
		expect(joinNameAndAmount('Alho', '2 dentes')).toBe('2 dentes Alho');
		expect(joinNameAndAmount('Café', '¼ chávena de chá')).toBe('¼ chávena de chá Café');
		expect(joinNameAndAmount('Sal', 'A gosto')).toBe('Sal A gosto');
		expect(joinNameAndAmount('Sal', '')).toBe('Sal');
	});
});

// ---- Saved real pages -------------------------------------------------------

const PAGES = fileURLToPath(new URL('../../../../../../fixtures/pages/', import.meta.url));
const present = existsSync(PAGES);

if (!present) {
	const message = `site-rules: saved pages SKIPPED, no folder at ${PAGES}. Save the recipe pages (DESIGN.md §11 step 6) to test the rules on real markup.`;
	console.warn(message);
	// The default reporter hides console output of passing tests.
	process.stderr.write(`${message}\n`);
}

interface PageFacts {
	url: string;
	ingredients: number;
	steps: number;
	notes?: number;
	servings?: boolean;
	time?: 'prepTime' | 'totalTime';
	macros?: boolean;
	description?: boolean;
}

/** Counts are the real counts in each saved page (2026-11-16). */
const FACTS: Record<string, PageFacts> = {
	'pescanova-medalhoes-oregaos.html': { url: 'https://www.pescanova.pt/receitas/medalhoes_de_pescada_no_forno_com_oregaos1', ingredients: 6, steps: 2, servings: true, time: 'totalTime' },
	'pescanova-salmao-limao.html': { url: 'https://www.pescanova.pt/receitas/salmao_no_forno_com_limao', ingredients: 8, steps: 5, servings: true, time: 'totalTime', description: true },
	'milaneza-salada-peru.html': { url: 'https://milaneza.pt/receitas/salada-de-peru-com-bacon', ingredients: 16, steps: 7, servings: true, time: 'totalTime' },
	'milaneza-espirais-wok.html': { url: 'https://milaneza.pt/receitas/espirais-wok-com-frango', ingredients: 14, steps: 4 },
	'dgs-estufado-frango.html': { url: 'https://alimentacaosaudavel.dgs.pt/receitas/estufado-de-frango-e-grao-de-bico/', ingredients: 13, steps: 3, notes: 1, servings: true, time: 'totalTime' },
	'dgs-bolonhesa-frango.html': { url: 'https://alimentacaosaudavel.dgs.pt/receitas/bolonhesa-de-frango-e-espinafres/', ingredients: 11, steps: 5, notes: 1, servings: true, time: 'totalTime' },
	'easyslim-frango-cerveja.html': { url: 'https://www.nutricaoeasyslim.com/receitas/frango-com-cerveja-e-limao/', ingredients: 9, steps: 5, servings: true, time: 'prepTime', macros: true },
	'easyslim-mini-quiches.html': { url: 'https://www.nutricaoeasyslim.com/receitas/mini-quiches/', ingredients: 5, steps: 4, servings: true, time: 'prepTime', macros: true },
	'dieta3passos-frango-cafe.html': { url: 'https://www.dieta3passos.pt/receita/carne/frango-a-cafe', ingredients: 6, steps: 6, servings: true, macros: true },
	'dieta3passos-mousse-lima.html': { url: 'https://www.dieta3passos.pt/receita/sobremesas/mousse-de-lima', ingredients: 4, steps: 4, servings: true, macros: true }
};

describe.skipIf(!present)('extractWithSiteRule on saved real pages', () => {
	const options = ingredientParserOptions({ ...DEFAULT_SETTINGS, recipeLocale: 'pt-PT' });
	const files = present ? readdirSync(PAGES).filter((f) => f.endsWith('.html')) : [];

	it('has facts for every saved page', () => {
		expect(files.filter((f) => !(f in FACTS))).toEqual([]);
	});

	for (const [file, facts] of Object.entries(FACTS)) {
		it.skipIf(!files.includes(file))(file, () => {
			const r = extractWithSiteRule(readFileSync(PAGES + file, 'utf8'), facts.url);
			expect(r).not.toBeNull();
			const ingredients = items(r!.ingredientGroups);
			const steps = items(r!.instructionGroups);
			expect(r!.title).not.toBe('');
			expect(ingredients.length).toBe(facts.ingredients);
			expect(steps.length).toBe(facts.steps);
			expect(items(r!.notesGroups).length).toBe(facts.notes ?? 0);
			// The DGS trap: an item that swallowed the items after it.
			for (const a of ingredients) {
				expect(ingredients.filter((b) => b !== a && a.includes(b))).toEqual([]);
			}
			// No bullets or step numbers left, no nutrition text as a step.
			expect(ingredients.filter((t) => /^[•\-*]/.test(t))).toEqual([]);
			expect(steps.filter((t) => /^(?:•|\d+\s*[.)]\s)/.test(t) || /kcal|valor nutricional/i.test(t))).toEqual([]);
			// A line that starts with a number reads with a quantity.
			for (const line of ingredients.filter((t) => /^\d/.test(t))) {
				expect(parseIngredientLine(line, options)?.quantity, line).not.toBeNull();
			}
			expect(r!.heroImage).toBeTruthy();
			if (facts.servings) expect(r!.servings).toMatch(/\d/);
			if (facts.time) expect(r![facts.time]).toBeGreaterThan(0);
			if (facts.macros) {
				for (const n of [r!.calories, r!.protein, r!.fat, r!.carbs]) expect(n).not.toBeNull();
			}
			if (facts.description) expect(r!.description).not.toBe('');
		});
	}
});
