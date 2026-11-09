import { describe, expect, it } from 'vitest';
import { renderInline, renderMarkdown, splitWikilink, type RenderEnv } from './markdown.ts';
import { DEFAULT_SETTINGS } from '@dishdown/core';
import { parseRecipeText } from './recipe-parse.ts';

const env: RenderEnv = {
	resolveRecipe: (t) => (t.toLowerCase() === 'arroz doce' ? '/recipes/arroz-doce' : null),
	resolveImage: (t) => (t === 'foto.jpg' || t === 'fotos/foto 2.jpg' ? `/images/${encodeURI(t)}` : null)
};

describe('raw HTML is escaped (html: false)', () => {
	it('escapes a script tag in a block and inline', () => {
		const html = renderMarkdown('Mexa bem.\n\n<script>alert("x")</script>\n\n<img src=x onerror=alert(1)>');
		expect(html).not.toContain('<script');
		expect(html).not.toContain('<img');
		expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
		expect(renderInline('a <b onclick="x">b</b>')).toBe('a &lt;b onclick=&quot;x&quot;&gt;b&lt;/b&gt;');
	});

	it('drops javascript: and data: link targets', () => {
		const html = renderMarkdown('[x](javascript:alert(1)) [y](data:text/html,hi) [z](https://example.com)');
		// markdown-it refuses the target and leaves the source as text: no href.
		expect(html).not.toContain('href="javascript:');
		expect(html).not.toContain('href="data:');
		expect(html).toContain('<a href="https://example.com">z</a>');
	});

	it('escapes HTML inside a wikilink label and an embed name', () => {
		expect(renderInline('[[<img src=x>]]', env)).toBe('&lt;img src=x&gt;');
		expect(renderInline('[[Arroz doce|<b>doce</b>]]', env)).toBe(
			'<a href="/recipes/arroz-doce" class="dd-wikilink">&lt;b&gt;doce&lt;/b&gt;</a>'
		);
		expect(renderInline('![[x"onerror="a.png]]', env)).toBe('x&quot;onerror=&quot;a');
	});

	it('escapes a script in a whole recipe, CRLF included', () => {
		const text = '---\ntags: [Food]\n---\n# R\n\n<script>alert(1)</script>\n\n---\n\n- *1* ovo <script>x</script>\n\n---\n\n1. Mexa <script>y</script>\n'.replace(
			/\n/g,
			'\r\n'
		);
		const parsed = parseRecipeText('R.md', text, { ...DEFAULT_SETTINGS, recipeLocale: 'pt-PT' }, 0);
		const all = [
			renderMarkdown(parsed.introMd),
			renderInline(parsed.ingredientGroups[0]!.lines[0]!.text),
			renderMarkdown(parsed.instructionGroups[0]!.steps[0]!)
		].join('\n');
		expect(all).not.toMatch(/<script/i);
		expect(all.match(/&lt;script&gt;/g)).toHaveLength(3);
	});
});

describe('Obsidian syntax', () => {
	it('splits target, heading and alias', () => {
		expect(splitWikilink('Arroz doce#Notas|o doce')).toEqual({ target: 'Arroz doce', label: 'o doce', alias: 'o doce' });
		expect(splitWikilink('Arroz doce')).toEqual({ target: 'Arroz doce', label: 'Arroz doce', alias: null });
	});

	it('links an existing recipe and leaves a missing one as plain text', () => {
		expect(renderInline('Veja [[Arroz doce]].', env)).toBe('Veja <a href="/recipes/arroz-doce" class="dd-wikilink">Arroz doce</a>.');
		expect(renderInline('Veja [[arroz doce|a sobremesa]].', env)).toBe(
			'Veja <a href="/recipes/arroz-doce" class="dd-wikilink">a sobremesa</a>.'
		);
		expect(renderInline('Veja [[Arroz doce#Notas]].', env)).toContain('href="/recipes/arroz-doce"');
		expect(renderInline('Veja [[Bolo de bolacha|o bolo]].', env)).toBe('Veja o bolo.');
	});

	it('turns an image embed into an image and drops an unresolved one to its name', () => {
		expect(renderInline('![[foto.jpg]]', env)).toBe('<img src="/images/foto.jpg" alt="foto" loading="lazy">');
		expect(renderInline('![[foto.jpg|300]]', env)).toBe('<img src="/images/foto.jpg" alt="foto" loading="lazy">');
		expect(renderInline('![[foto.jpg|Prato pronto]]', env)).toBe('<img src="/images/foto.jpg" alt="Prato pronto" loading="lazy">');
		expect(renderInline('![[falta.png]]', env)).toBe('falta');
		// A non-image embed reads as a link to the note.
		expect(renderInline('![[Arroz doce]]', env)).toContain('href="/recipes/arroz-doce"');
	});

	it('rewrites a relative Markdown image through the image resolver', () => {
		expect(renderInline('![prato](fotos/foto%202.jpg)', env)).toBe(
			'<img src="/images/fotos/foto%202.jpg" alt="prato" loading="lazy">'
		);
		expect(renderInline('![prato](nada.jpg)', env)).toBe('prato');
		expect(renderInline('![ext](https://example.com/p.jpg)', env)).toBe(
			'<img src="https://example.com/p.jpg" alt="ext" loading="lazy">'
		);
	});

	it('leaves wikilinks inside code alone', () => {
		expect(renderInline('`[[Arroz doce]]`', env)).toBe('<code>[[Arroz doce]]</code>');
		expect(renderMarkdown('```\n[[Arroz doce]]\n```', env)).toBe('<pre><code>[[Arroz doce]]\n</code></pre>\n');
	});
});

describe('duration marking', () => {
	it('wraps durations when asked, and only then', () => {
		const md = 'Coza 15 a 20 minutos e sirva.';
		expect(renderMarkdown(md, { durations: true })).toBe(
			'<p>Coza <span class="dd-duration" data-min-seconds="900" data-max-seconds="1200">15 a 20 minutos</span> e sirva.</p>\n'
		);
		expect(renderMarkdown(md)).toBe('<p>Coza 15 a 20 minutos e sirva.</p>\n');
	});

	it('does not mark inside links or code', () => {
		const html = renderMarkdown('[10 minutos](https://example.com) `5 minutos` 2 minutes', { durations: true });
		expect(html).toContain('<a href="https://example.com">10 minutos</a>');
		expect(html).toContain('<code>5 minutos</code>');
		expect(html).toContain('data-max-seconds="120">2 minutes</span>');
	});

	it('escapes the text around a duration', () => {
		const html = renderMarkdown('<b> 5 minutos </b>', { durations: true });
		expect(html).toBe('<p>&lt;b&gt; <span class="dd-duration" data-min-seconds="300" data-max-seconds="300">5 minutos</span> &lt;/b&gt;</p>\n');
	});
});
