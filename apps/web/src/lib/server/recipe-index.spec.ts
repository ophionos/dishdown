import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, formatScaledIngredient } from '@dishdown/core';
import { startApp } from './app-state.ts';
import { parseRecipeText } from './recipe-parse.ts';
import { galleryPageData, recipePageView } from './recipe-view.ts';
import { capturingLogger, EXAMPLES_DATA_DIR } from './test-helpers.ts';

async function examples(locale = 'pt-PT') {
	const log = capturingLogger();
	const app = await startApp({
		env: { DISHDOWN_DATA_DIR: EXAMPLES_DATA_DIR, DISHDOWN_LOCALE: locale },
		watch: false,
		log,
		// Never create dishdown.db inside the committed examples folder.
		database: ':memory:'
	});
	return { ...app, log };
}

describe('the index over examples/pt-PT', () => {
	it('indexes every example recipe with a stable slug', async () => {
		const { index, log } = await examples();
		expect(index.size).toBe(5);
		expect(index.all().map((r) => [r.slug, r.path])).toEqual([
			['arroz-de-tomate-com-ovo', 'Arroz de tomate com ovo.md'],
			['sobremesas-arroz-doce-rapido', 'Sobremesas/Arroz doce rápido.md'],
			['lemon-yogurt-cake', 'Lemon Yogurt Cake.md'],
			['salada-de-grao-e-atum', 'Salada de grão e atum.md'],
			['sopa-de-legumes', 'Sopa de legumes.md']
		]);
		expect(log.messages.filter((m) => m.startsWith('error') || m.startsWith('warn'))).toEqual([]);
	});

	it('builds the gallery list with resolved images, tags and times', async () => {
		const { index, config } = await examples();
		const data = galleryPageData(index, config.locale);
		const bySlug = new Map(data.recipes.map((r) => [r.slug, r]));
		const arroz = bySlug.get('arroz-de-tomate-com-ovo')!;
		expect(arroz.image).toBe('/images/arroz-de-tomate.svg');
		expect(arroz.totalTime).toBe(40);
		expect(arroz.servings).toBe(4);
		expect(arroz.href).toBe('/recipes/arroz-de-tomate-com-ovo');
		// An attachment next to the note, found from the first body image.
		expect(bySlug.get('lemon-yogurt-cake')!.image).toBe('/images/lemon-cake.svg');
		expect(bySlug.get('sobremesas-arroz-doce-rapido')!.image).toBe('/images/Sobremesas/arroz-doce.svg');
		expect(bySlug.get('sobremesas-arroz-doce-rapido')!.folder).toBe('Sobremesas');
		// "#Food" in frontmatter is the tag "Food".
		expect(bySlug.get('salada-de-grao-e-atum')!.tags).toEqual(['Food', 'Fish']);
		expect(data.tags).toEqual(['Dessert', 'Fish', 'Food', 'Vegan']);
		expect(data.folders).toEqual(['Sobremesas']);
		expect(data.locale).toBe('pt-PT');
	});

	it('reads a pt-PT RecipeMD recipe with sub-groups, steps and a Notas section', async () => {
		const { index, config } = await examples();
		const view = recipePageView(index, 'arroz-de-tomate-com-ovo', config.locale)!;
		expect(view.format).toBe('recipemd');
		expect(view.introHtml).toBe('<p>Um arroz malandro de semana, feito com o que há na despensa.</p>\n');
		expect(view.ingredientGroups.map((g) => g.heading)).toEqual(['Para o refogado', 'Para o arroz']);
		const alho = view.ingredientGroups[0]!.lines[1]!;
		expect(alho.raw).toBe('- *2 dentes* de alho');
		expect(alho.html).toBe('<em>2 dentes</em> de alho');
		expect(alho.parsed).toMatchObject({ quantity: 2, unit: 'dente', name: 'alho' });
		expect(alho.joiner).toBe('de');
		expect(formatScaledIngredient(alho.parsed!, 2, { joiner: alho.joiner, locale: config.locale })).toBe('4 dentes de alho');

		expect(view.instructionGroups.map((g) => [g.heading, g.headingLevel, g.steps.length])).toEqual([
			['Refogado', 3, 2],
			['Arroz', 3, 3]
		]);
		expect(view.instructionGroups[1]!.steps[1]!.html).toContain(
			'<span class="dd-duration" data-min-seconds="900" data-max-seconds="1080">15 a 18 minutos</span>'
		);
		expect(view.sections.map((s) => [s.heading, s.level])).toEqual([['Notas', 2]]);
		expect(view.sections[0]!.html).toContain(
			'<a href="/recipes/sobremesas-arroz-doce-rapido" class="dd-wikilink">arroz doce</a>'
		);
		expect(view.sections[0]!.html).toContain('<a href="/recipes/salada-de-grao-e-atum" class="dd-wikilink">Salada de grão e atum</a>');
		// The opening RecipeMD divider is not left behind as a rule.
		expect(view.introHtml).not.toContain('<hr');
	});

	it('reads an English heading-based recipe', async () => {
		const { index } = await examples('en');
		const view = recipePageView(index, 'lemon-yogurt-cake', 'en')!;
		expect(view.format).toBe('heading');
		expect(view.ingredientGroups.map((g) => [g.heading, g.lines.length])).toEqual([
			[null, 7],
			['Glaze', 2]
		]);
		expect(view.instructionGroups).toHaveLength(1);
		expect(view.instructionGroups[0]!.steps[3]!.html).toContain('data-min-seconds="1500" data-max-seconds="1800">25-30 minutes</span>');
		expect(view.sections.map((s) => s.heading)).toEqual(['Notes']);
		// The hero embed is shown as the image, so it is removed from the body.
		expect(view.introHtml).not.toContain('<img');
		expect(view.introHtml).toContain('A plain loaf cake');
	});

	it('renders a link to a missing recipe as plain text', async () => {
		const { index, config } = await examples();
		const view = recipePageView(index, 'sobremesas-arroz-doce-rapido', config.locale)!;
		const last = view.instructionGroups[0]!.steps.at(-1)!.html;
		expect(last).toContain('<a href="/recipes/arroz-de-tomate-com-ovo" class="dd-wikilink">Arroz de tomate com ovo</a>');
		expect(last).toContain('com a Receita que não existe.');
	});

	it('returns null for an unknown slug', async () => {
		const { index } = await examples();
		expect(recipePageView(index, 'nope', 'pt-PT')).toBeNull();
	});
});

describe('the CRLF example recipe', () => {
	const path = join(EXAMPLES_DATA_DIR, 'recipes', 'Sopa de legumes.md');

	it('is still CRLF on disk (examples/** -text)', () => {
		const text = readFileSync(path, 'utf8');
		expect(text).toContain('\r\n');
		expect(text.replace(/\r\n/g, '')).not.toContain('\n');
	});

	it('parses the same as its LF twin, with no "\\r" in any field', () => {
		const crlf = readFileSync(path, 'utf8');
		const lf = crlf.replace(/\r\n/g, '\n');
		const settings = { ...DEFAULT_SETTINGS, recipeLocale: 'pt-PT' };
		const a = parseRecipeText('Sopa de legumes.md', crlf, settings, 1);
		const b = parseRecipeText('Sopa de legumes.md', lf, settings, 1);
		expect(a).toEqual(b);
		expect(JSON.stringify(a)).not.toContain('\\r');
		expect(a.format).toBe('recipemd');
		expect(a.ingredientGroups[0]!.lines).toHaveLength(7);
		expect(a.instructionGroups[0]!.steps).toHaveLength(3);
	});

	it('is in the index with its steps and durations', async () => {
		const { index, config } = await examples();
		const view = recipePageView(index, 'sopa-de-legumes', config.locale)!;
		expect(view.ingredientGroups[0]!.lines[4]!.parsed).toMatchObject({ quantity: 1.5, unit: 'l', name: 'água' });
		expect(view.instructionGroups[0]!.steps[1]!.html).toContain('data-min-seconds="1200" data-max-seconds="1500"');
		expect(view.sections.map((s) => s.heading)).toEqual(['Notas']);
		expect(JSON.stringify(view)).not.toContain('\\r');
	});
});
