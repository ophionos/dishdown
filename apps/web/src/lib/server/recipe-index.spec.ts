import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, formatScaledIngredient } from '@dishdown/core';
import { startApp } from './app-state.ts';
import { parseRecipeText } from './recipe-parse.ts';
import { galleryPageData, recipePageView } from './recipe-view.ts';
import { capturingLogger, EXAMPLES_DATA_DIR, note, startNotesApp } from './test-helpers.ts';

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

describe('recipe references (#36): resolveRecipeRef', () => {
	const HOL = 'Molho holandês';
	let ctx: Awaited<ReturnType<typeof startNotesApp>>;

	beforeAll(async () => {
		ctx = await startNotesApp({
			'Molhos/Molho holandês.md': note(['- *3* gemas']),
			'Sopas/Doce.md': note(['- *1* ovo']),
			'Sobremesas/Doce.md': note(['- *2* ovos']),
			'Prato.md': note(['- *½* [[Molho holandês]]'])
		});
	});
	afterAll(() => ctx.cleanup());

	it('finds a note by its unique basename, even in a subfolder', () => {
		expect(ctx.app.index.resolveRecipeRef(HOL)?.path).toBe('Molhos/Molho holandês.md');
	});

	it('finds a note by its path', () => {
		expect(ctx.app.index.resolveRecipeRef('Molhos/Molho holandês')?.path).toBe('Molhos/Molho holandês.md');
	});

	it('ignores case and a ".md" suffix', () => {
		expect(ctx.app.index.resolveRecipeRef('MOLHO HOLANDÊS')?.path).toBe('Molhos/Molho holandês.md');
		expect(ctx.app.index.resolveRecipeRef('molhos/molho holandês.md')?.path).toBe('Molhos/Molho holandês.md');
		expect(ctx.app.index.resolveRecipeRef('Molho holandês.MD')?.path).toBe('Molhos/Molho holandês.md');
	});

	it('treats a decomposed accent like a composed one', () => {
		expect(ctx.app.index.resolveRecipeRef('Molho holandês')?.path).toBe('Molhos/Molho holandês.md');
	});

	it('returns null for an ambiguous basename, but a path still resolves', () => {
		expect(ctx.app.index.resolveRecipeRef('Doce')).toBeNull();
		expect(ctx.app.index.resolveRecipeRef('Sopas/Doce')?.path).toBe('Sopas/Doce.md');
	});

	it('returns null for a missing note', () => {
		expect(ctx.app.index.resolveRecipeRef('Molho inglês')).toBeNull();
		expect(ctx.app.index.resolveRecipeRef('Outra/Molho holandês')).toBeNull();
		expect(ctx.app.index.resolveRecipeRef('  ')).toBeNull();
	});

	it('does not use the heading of a note as a name', () => {
		// Every note above starts with "# Nota", but the name is the file name.
		expect(ctx.app.index.resolveRecipeRef('Nota')).toBeNull();
	});

	it('resolveWikilink resolves a unique basename in a subfolder, and an ambiguous one by shortest path', () => {
		expect(ctx.app.index.resolveWikilink(HOL)?.path).toBe('Molhos/Molho holandês.md');
		// Ambiguous: the page link keeps the title fallback (the shortest path), a reference does not expand.
		expect(ctx.app.index.resolveWikilink('Doce')?.path).toBe('Sopas/Doce.md');
	});
});

describe('recipe references (#128): usedIn', () => {
	const paths = (list: readonly { path: string }[]) => list.map((r) => r.path);

	it('lists every recipe that uses a note, sorted by title, once each', async () => {
		const ctx = await startNotesApp({
			'Molhos/Molho.md': note(['- *3* gemas']),
			'Zebra.md': note(['- *½* [[Molho]]'], '\r\n'),
			'Arroz.md': note(['- *1* [[Molhos/Molho]]', '- *2* [[Molho]]']),
			'Solto.md': note(['- *1* ovo'])
		});
		try {
			const { index } = ctx.app;
			expect(paths(index.usedIn('Molhos/Molho.md'))).toEqual(['Arroz.md', 'Zebra.md']);
			expect(index.usedIn('Solto.md')).toEqual([]);
			expect(index.usedIn('Missing.md')).toEqual([]);
		} finally {
			await ctx.cleanup();
		}
	});

	it('gives nothing for a bare name that two notes share', async () => {
		const ctx = await startNotesApp({
			'Sopas/Doce.md': note(['- *1* ovo']),
			'Sobremesas/Doce.md': note(['- *2* ovos']),
			'Prato.md': note(['- *½* [[Doce]]'])
		});
		try {
			expect(ctx.app.index.usedIn('Sopas/Doce.md')).toEqual([]);
			expect(ctx.app.index.usedIn('Sobremesas/Doce.md')).toEqual([]);
		} finally {
			await ctx.cleanup();
		}
	});

	it('ignores a line with a unit, a link in prose and a link in the method', async () => {
		const ctx = await startNotesApp({
			'Molho.md': note(['- *3* gemas']),
			'Unidade.md': note(['- *200 g* [[Molho]]']),
			'Prosa.md': note(['- *1* ovo com [[Molho]]']),
			'Metodo.md': ['# Nota', '', '---', '', '- *1* ovo', '', '---', '', '1. Sirva com [[Molho]].', ''].join('\n')
		});
		try {
			expect(ctx.app.index.usedIn('Molho.md')).toEqual([]);
		} finally {
			await ctx.cleanup();
		}
	});

	it('excludes a recipe that links itself', async () => {
		const ctx = await startNotesApp({ 'Molho.md': note(['- *1* [[Molho]]']), 'Prato.md': note(['- *1* [[Molho]]']) });
		try {
			expect(paths(ctx.app.index.usedIn('Molho.md'))).toEqual(['Prato.md']);
		} finally {
			await ctx.cleanup();
		}
	});

	it('drops a user after its link is removed and the index syncs', async () => {
		const ctx = await startNotesApp({ 'Molho.md': note(['- *3* gemas']), 'Prato.md': note(['- *1* [[Molho]]']) });
		try {
			expect(paths(ctx.app.index.usedIn('Molho.md'))).toEqual(['Prato.md']);
			await writeFile(join(ctx.dir, 'recipes', 'Prato.md'), note(['- *1* ovo e mais']));
			await ctx.app.index.sync();
			expect(ctx.app.index.usedIn('Molho.md')).toEqual([]);
		} finally {
			await ctx.cleanup();
		}
	});
});

describe('the sorted recipe list', () => {
	it('is the same array until the index changes, then a new sorted one', async () => {
		const { app, dir, cleanup } = await startNotesApp({ 'Zebra.md': note(['- *1* ovo']), 'Maçã.md': note(['- *1* ovo']) });
		try {
			const first = app.index.all();
			expect(app.index.all()).toBe(first);
			expect(first.map((r) => r.path)).toEqual(['Maçã.md', 'Zebra.md']);

			await writeFile(join(dir, 'recipes', 'Bolo.md'), note(['- *2* ovos']));
			await app.index.sync();
			const second = app.index.all();
			expect(second).not.toBe(first);
			expect(second.map((r) => r.path)).toEqual(['Bolo.md', 'Maçã.md', 'Zebra.md']);
			expect(app.index.all()).toBe(second);
		} finally {
			await cleanup();
		}
	});
});
