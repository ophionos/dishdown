import { describe, expect, it } from 'vitest';
import { schemaRecipeToExtracted } from '@dishdown/core';
import { decodeHtml, findRecipeInHtml, pageMainText } from './html-recipe.ts';

const page = (head: string, body = '') => `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;

describe('findRecipeInHtml: JSON-LD', () => {
	it('reads a Recipe in a @graph, after another script', () => {
		const html = page(
			`<script type="application/ld+json">{"@type":"Organization","name":"Site"}</script>
			<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebPage"},{"@type":"Recipe","name":"Arroz de pato","recipeIngredient":["1 pato"]}]}</script>`
		);
		expect(findRecipeInHtml(html)?.['name']).toBe('Arroz de pato');
	});

	it('repairs raw line breaks, a trailing comma, a comment wrapper and an upper-case type', () => {
		const html = page(`<script type="Application/LD+JSON"><!--
			{"@type": "Recipe", "name": "Caldo verde",
			 "recipeInstructions": "Coza as batatas.
Junte a couve.", }
		--></script>`);
		const node = findRecipeInHtml(html)!;
		expect(node['name']).toBe('Caldo verde');
		expect(schemaRecipeToExtracted(node, '')!.instructionGroups[0]!.items).toEqual(['Coza as batatas. Junte a couve.']);
	});

	it('skips JSON that cannot be read and goes on', () => {
		const html = page(`<script type="application/ld+json">{broken</script><script type="application/ld+json">[{"@type":"Recipe","name":"Ok"}]</script>`);
		expect(findRecipeInHtml(html)?.['name']).toBe('Ok');
	});

	it('gives null for a page without recipe data', () => {
		expect(findRecipeInHtml(page('<title>Blog</title>', '<p>Nada.</p>'))).toBeNull();
	});
});

describe('findRecipeInHtml: microdata', () => {
	const html = page(
		'',
		`<article itemscope itemtype="https://schema.org/Recipe">
			<h1 itemprop="name">Pastéis de nata</h1>
			<img itemprop="image" src="/img/nata.jpg">
			<meta itemprop="prepTime" content="PT30M">
			<span itemprop="recipeYield">12 pastéis</span>
			<ul>
				<li itemprop="recipeIngredient">500 ml de leite</li>
				<li itemprop="recipeIngredient">6 gemas &amp; açúcar</li>
			</ul>
			<div itemprop="recipeInstructions"><ol><li>Faça o creme.</li><li>Forre as formas.</li></ol></div>
			<div itemprop="nutrition" itemscope itemtype="https://schema.org/NutritionInformation">
				<span itemprop="calories">250 kcal</span>
			</div>
			<div itemprop="author" itemscope itemtype="https://schema.org/Person"><span itemprop="name">Avó</span></div>
		</article>`
	);

	it('reads properties, nested items and attribute values', () => {
		const node = findRecipeInHtml(html)!;
		expect(node['name']).toBe('Pastéis de nata');
		expect(node['image']).toBe('/img/nata.jpg');
		expect(node['prepTime']).toBe('PT30M');
		expect(node['recipeIngredient']).toEqual(['500 ml de leite', '6 gemas & açúcar']);
		// A nested item's name is not the recipe's name.
		expect((node['author'] as Record<string, unknown>)['name']).toBe('Avó');
	});

	it('maps to an extracted recipe with one step per list item', () => {
		const r = schemaRecipeToExtracted(findRecipeInHtml(html)!, 'https://x.pt/r')!;
		expect(r.instructionGroups).toEqual([{ name: null, items: ['Faça o creme.', 'Forre as formas.'] }]);
		expect(r.servings).toBe('12 pastéis');
		expect(r.prepTime).toBe(30);
		expect(r.calories).toBe(250);
	});

	it('prefers JSON-LD when a page has both', () => {
		const both = html.replace('<head>', '<head><script type="application/ld+json">{"@type":"Recipe","name":"Do JSON"}</script>');
		expect(findRecipeInHtml(both)?.['name']).toBe('Do JSON');
	});
});

describe('decodeHtml', () => {
	const latin1 = Uint8Array.from([...'<p>P'].map((c) => c.charCodeAt(0)).concat([0xe3, 0x6f])); // "<p>Pão" in ISO-8859-1

	it('uses the charset from the header, then from a meta tag, then UTF-8', () => {
		expect(decodeHtml(latin1, 'text/html; charset=ISO-8859-1')).toBe('<p>Pão');
		const meta = Uint8Array.from([...Buffer.from('<meta charset="windows-1252">'), ...latin1]);
		expect(decodeHtml(meta, 'text/html')).toContain('Pão');
		expect(decodeHtml(Buffer.from('<p>Pão'), 'text/html')).toBe('<p>Pão');
		expect(decodeHtml(Buffer.from('<p>Pão'), 'text/html; charset=nonsense')).toBe('<p>Pão');
	});
});

describe('pageMainText', () => {
	it('reads main without page furniture, one block per line, with the share image', () => {
		const html = page(
			`<meta content="/img/bolo.jpg" property="og:image">`,
			`<header><h1>Site</h1><nav>Receitas</nav></header>
			<main><h1>Bolo  de laranja</h1><script>var x = 1;</script>
			<h2>Ingredientes</h2><ul><li>3 ovos</li><li>200 g de açúcar</li></ul>
			<p>Bata os <b>ovos</b>.</p><form><button>Comentar</button></form></main>
			<footer>© Site</footer>`
		);
		expect(pageMainText(html)).toEqual({
			title: 'Bolo de laranja',
			text: 'Bolo de laranja\nIngredientes\n3 ovos\n200 g de açúcar\nBata os ovos.',
			image: '/img/bolo.jpg'
		});
	});

	it('falls back to article, then the body', () => {
		expect(pageMainText(page('', '<nav>x</nav><article><p>Sopa</p></article><p>Outro</p>')).text).toBe('Sopa');
		expect(pageMainText(page('', '<main> </main><p>Só o corpo</p>'))).toEqual({ title: '', text: 'Só o corpo', image: null });
	});
});
