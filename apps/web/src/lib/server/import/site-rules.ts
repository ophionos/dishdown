/**
 * Per-site import rules for Portuguese recipe sites (DESIGN.md §8 and §11
 * step 6, **Decided**). These sites have no usable schema.org Recipe data, or
 * microdata that reads poorly, so each rule reads the page by its markup.
 *
 * A rule is found by the page's host: the host itself or any subdomain of it
 * ("www."), never a substring. `importFromUrl` runs a rule with
 * `beforeSchema` before the schema.org reader, and every other rule after it
 * (real Recipe data, if a site adds it, wins). Both run before the text
 * fallback. A result without ingredients and steps counts as no result.
 *
 * Each rule is tested on a hand-made page in `fixtures/` and on the saved
 * real pages in the root `fixtures/pages/` (gitignored: other people's content).
 */
import { load, type Cheerio, type CheerioAPI } from 'cheerio/slim';
import type { AnyNode, Element } from 'domhandler';
import { parseImportDuration, parseNutrient, type ExtractedRecipe, type ImportedGroup } from '@dishdown/core';

export interface SiteRule {
	/** The registrable host; subdomains match too. */
	host: string;
	/** True when the rule must win over the page's own schema.org data. */
	beforeSchema: boolean;
	read: ($: CheerioAPI, url: string) => ExtractedRecipe | null;
}

/** Collapses white space (no-break spaces too) into one line. */
function clean(text: string | undefined): string {
	return (text ?? '').replace(/\s+/g, ' ').trim();
}

/** Lower case without accents, for matching labels and headings. */
function fold(text: string): string {
	return clean(text).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** Only the text nodes directly in the element, not in its children. */
function ownText($: CheerioAPI, el: Cheerio<AnyNode>): string {
	return clean(
		el
			.contents()
			.toArray()
			.filter((n) => n.type === 'text')
			.map((n) => $(n).text())
			.join(' ')
	);
}

/** A nutrient number from "41,5 g" or "265 Kcal": the decimal comma becomes a point first. */
function nutrientNumber(text: string): number | null {
	return parseNutrient(text.replace(/(\d),(\d)/g, '$1.$2'));
}

function texts($: CheerioAPI, list: Cheerio<AnyNode>): string[] {
	return list
		.toArray()
		.map((el) => clean($(el).text()))
		.filter((t) => t !== '');
}

function group(items: string[], name: string | null = null): ImportedGroup[] {
	return items.length > 0 ? [{ name, items }] : [];
}

function emptyRecipe(title: string, url: string): ExtractedRecipe {
	return {
		title,
		description: '',
		heroImage: null,
		servings: null,
		prepTime: null,
		cookTime: null,
		totalTime: null,
		ingredientGroups: [],
		instructionGroups: [],
		notesGroups: [],
		sourceUrl: url,
		calories: null,
		protein: null,
		fat: null,
		carbs: null
	};
}

/** The first element whose own folded text is the heading (a trailing ":" is ignored). */
function headingEl($: CheerioAPI, scope: Cheerio<AnyNode>, selector: string, heading: string): Cheerio<Element> {
	const found = scope
		.find(selector)
		.toArray()
		.find((el) => fold($(el).text()).replace(/:$/, '') === heading);
	return found ? $(found) : $([] as Element[]);
}

/**
 * dieta3passos shows the name, then the amount, in two paragraphs. The pt-PT
 * parser reads a quantity only at the start of a line, so a numeric amount
 * goes first ("300g Peixe branco"); an amount in words stays after the name
 * ("Sal e pimenta A gosto"), where the parser reads it as a note. No word is
 * added or changed.
 */
export function joinNameAndAmount(name: string, amount: string): string {
	if (!amount) return name;
	if (!name) return amount;
	return /^[\d¼-¾⅐-⅞]/.test(amount) ? `${amount} ${name}` : `${name} ${amount}`;
}

// pescanova.pt: schema.org microdata. Runs before the schema.org reader: the
// generic reader keeps the "•" of each ingredient, the "1. " of each step,
// and reads the introduction and the closing links as steps.
function readPescanova($: CheerioAPI, url: string): ExtractedRecipe | null {
	const root = $('[itemscope][itemtype$="schema.org/Recipe"]').first();
	if (root.length === 0) return null;
	const recipe = emptyRecipe(clean(root.find('[itemprop="name"]').first().text()), url);
	recipe.heroImage = root.find('img[itemprop="image"]').first().attr('src')?.trim() || null;
	recipe.servings = clean(root.find('[itemprop="recipeYield"]').first().text()) || null;
	recipe.totalTime = parseImportDuration(clean(root.find('[itemprop="totalTime"]').first().text()));

	let ingredients = texts($, root.find('[itemprop="ingredients"]'));
	if (ingredients.length === 0) {
		ingredients = texts($, root.find('[itemprop="recipeIngredient"] li')).map((t) => t.replace(/^•\s*/, ''));
	}
	recipe.ingredientGroups = group(ingredients);

	const details = root.find('[itemprop="recipeInstructions"]').first();
	const listItems = details.find('li');
	if (listItems.length > 0) {
		// A numbered list: the paragraphs before it introduce the recipe; the
		// ones after it link to other recipes and are left out.
		recipe.instructionGroups = group(texts($, listItems));
		const firstList = details.find('ol, ul').first();
		recipe.description = texts($, firstList.prevAll('p'))
			.reverse()
			.join('\n\n');
	} else {
		// Paragraph steps, numbered in the text ("1. Descongelar …").
		recipe.instructionGroups = group(texts($, details.find('p')).map((t) => t.replace(/^\d+\s*[.)]\s*/, '')));
	}
	return recipe;
}

// dietaeasyslim.com: Yoast data only. A facts row (label `p`, value `h6`),
// h2 sections with an optional `h6` group name before each list, and a
// nutrition row whose first label and value are the per-dose number.
function readEasySlim($: CheerioAPI, url: string): ExtractedRecipe | null {
	const title = clean($('h1').filter((_, el) => clean($(el).text()) !== '').first().text());
	if (!title) return null;
	const recipe = emptyRecipe(title, url);

	for (const el of $('.icon-list-container').toArray()) {
		const label = fold($(el).find('p').first().text());
		const value = clean($(el).find('h6').first().text());
		if (!value) continue;
		if (label.startsWith('porc')) recipe.servings = value;
		else if (label.startsWith('preparacao')) recipe.prepTime = parseImportDuration(value);
		else if (label.startsWith('info calorica')) recipe.calories = nutrientNumber(value);
	}
	for (const el of $('.icon-list-container-vertical').toArray()) {
		// The first pair only: the second is a sub-value ("das quais saturadas").
		const label = fold($(el).find('p').first().text());
		const value = nutrientNumber(clean($(el).find('h6').first().text()));
		if (value === null) continue;
		if (label.startsWith('calorias')) recipe.calories = value;
		else if (label.startsWith('proteina')) recipe.protein = value;
		else if (label.startsWith('gordura')) recipe.fat = value;
		else if (label.startsWith('hidratos')) recipe.carbs = value;
	}

	const sectionGroups = (heading: string): ImportedGroup[] => {
		const groups: ImportedGroup[] = [];
		let name: string | null = null;
		for (const el of headingEl($, $('body'), 'h2', heading).nextAll().toArray()) {
			if (el.name === 'h6') name = clean($(el).text()) || null;
			else if (el.name === 'ul') {
				const items = texts($, $(el).children('li')).map((t) => t.replace(/^•\s*/, ''));
				groups.push(...group(items, name));
				name = null;
			}
		}
		return groups;
	};
	recipe.ingredientGroups = sectionGroups('ingredientes');
	recipe.instructionGroups = sectionGroups('preparacao');
	return recipe;
}

// alimentacaosaudavel.dgs.pt: Yoast data only. DGS never closes its `<li>`
// tags, so an item can hold every later item: only the item's own text nodes
// are read. The steps are the paragraphs of the post body up to "Truques e
// dicas"; the paragraphs after it are notes.
function readDgs($: CheerioAPI, url: string): ExtractedRecipe | null {
	const title = clean($('h1').first().text());
	if (!title) return null;
	const recipe = emptyRecipe(title, url);
	recipe.heroImage = $('figure.post-header-image img').first().attr('src')?.trim() || null;

	for (const el of $('.details-container').toArray()) {
		const label = fold($(el).find('.details-label').first().text());
		const value = ownText($, $(el));
		if (!value) continue;
		if (label.startsWith('esta receita serve')) recipe.servings = value;
		else if (label.startsWith('pode ser preparada em')) recipe.totalTime = parseImportDuration(value);
	}

	recipe.ingredientGroups = group(
		$('ul.list-ingredients li')
			.toArray()
			.map((el) => ownText($, $(el)))
			.filter((t) => t !== '')
	);

	const steps: string[] = [];
	const notes: string[] = [];
	let inNotes = false;
	for (const el of $('.post-body p').toArray()) {
		const text = clean($(el).text());
		if (!text) continue;
		if (/^truques e dicas:?$/.test(fold(text))) {
			inNotes = true;
			continue;
		}
		(inNotes ? notes : steps).push(text);
	}
	recipe.instructionGroups = group(steps);
	recipe.notesGroups = group(notes);
	return recipe;
}

/** The macros of dieta3passos's "Valor Nutricional" text, by their labels. */
function dieta3PassosNutrition(text: string, recipe: ExtractedRecipe): void {
	const value = (pattern: RegExp): number | null => {
		const m = pattern.exec(text);
		return m ? nutrientNumber(m[1]!) : null;
	};
	const number = String.raw`(\d+(?:[.,]\d+)?)`;
	recipe.calories = value(new RegExp(`${number}\\s*kcal`, 'i')) ?? recipe.calories;
	recipe.protein = value(new RegExp(`${number}\\s*g\\s+de\\s+prote`, 'i'));
	recipe.fat = value(new RegExp(`${number}\\s*g\\s+de\\s+l[ií]pidos`, 'i'));
	recipe.carbs = value(new RegExp(`${number}\\s*g\\s+de\\s+hidratos`, 'i'));
}

// dieta3passos.pt: Yoast data only. The ingredients are shown twice (phone
// and desktop) with the name and the amount in separate paragraphs; the
// first copy is read. The last step is the nutrition text: it goes to the
// nutrition fields, not the steps.
function readDieta3Passos($: CheerioAPI, url: string): ExtractedRecipe | null {
	const h1 = $('h1').first();
	const title = clean(h1.text());
	if (!title) return null;
	const recipe = emptyRecipe(title, url);
	const header = h1.closest('section');
	recipe.heroImage = header.find('img').first().attr('src')?.trim() || null;
	for (const el of header.find('p').toArray()) {
		const label = fold($(el).text()).replace(/:$/, '');
		const value = clean($(el).next('h5').text());
		if (!value) continue;
		if (label === 'porcoes') recipe.servings = value;
		else if (label === 'kcal') recipe.calories = nutrientNumber(value);
	}

	const ingredients = headingEl($, $('body'), 'h5', 'ingredientes')
		.parent()
		.children('div')
		.toArray()
		.map((el) => {
			const [name, amount] = $(el)
				.children('p')
				.toArray()
				.map((p) => clean($(p).text()));
			return joinNameAndAmount(name ?? '', amount ?? '');
		})
		.filter((t) => t !== '');
	recipe.ingredientGroups = group(ingredients);

	const steps: string[] = [];
	for (const el of headingEl($, $('body'), 'h5', 'modo de preparacao').parent().children('div').toArray()) {
		const [label, text] = $(el)
			.children('p')
			.toArray()
			.map((p) => clean($(p).text()));
		if (!text) continue;
		if (fold(label ?? '').startsWith('valor nutricional')) dieta3PassosNutrition(text, recipe);
		else steps.push(text);
	}
	recipe.instructionGroups = group(steps);
	return recipe;
}

// milaneza.pt: no structured data. The page has two elements with the id
// "hero": the second has the title and a "Fácil • 20min • 4 pessoas" line,
// and the recipe photo as a CSS background (the `<img>` is the pasta packet).
// The sections in `#recipe` are found by their heading text.
function readMilaneza($: CheerioAPI, url: string): ExtractedRecipe | null {
	const root = $('[id="recipe"]').first();
	if (root.length === 0) return null;
	const hero = $('[id="hero"]');
	const titleEl = hero.find('p').filter((_, el) => clean($(el).text()) !== '').first();
	const title = clean(titleEl.text()) || clean(hero.find('span').last().text());
	if (!title) return null;
	const recipe = emptyRecipe(title, url);

	for (const part of clean(titleEl.next('p').text()).split('•').map((p) => clean(p))) {
		if (/^\d+\s*pessoas?$/i.test(part)) recipe.servings = part;
		else if (/^\d+\s*(?:min|h)/i.test(part)) recipe.totalTime = parseImportDuration(part);
	}
	const style = hero.find('[style*="background-image"]').first().attr('style') ?? '';
	recipe.heroImage = /url\(\s*['"]?([^'")]+?)['"]?\s*\)/.exec(style)?.[1] ?? null;

	const listAfter = (heading: string): string[] =>
		texts($, headingEl($, root, 'p, h2, h3, h4', heading).nextAll('ul, ol').first().children('li'));
	recipe.ingredientGroups = group(listAfter('ingredientes'));
	recipe.instructionGroups = group(listAfter('preparacao'));
	return recipe;
}

const RULES: SiteRule[] = [
	{ host: 'pescanova.pt', beforeSchema: true, read: readPescanova },
	// EasySlim moved to nutricaoeasyslim.com (2026-11: the old host answers 301).
	// The address in the browser is the new one; old links still redirect.
	{ host: 'nutricaoeasyslim.com', beforeSchema: false, read: readEasySlim },
	{ host: 'dietaeasyslim.com', beforeSchema: false, read: readEasySlim },
	{ host: 'alimentacaosaudavel.dgs.pt', beforeSchema: false, read: readDgs },
	{ host: 'dieta3passos.pt', beforeSchema: false, read: readDieta3Passos },
	{ host: 'milaneza.pt', beforeSchema: false, read: readMilaneza }
];

function hostOf(url: string): string | null {
	try {
		return new URL(url).hostname.toLowerCase();
	} catch {
		return null;
	}
}

/** The rule for the first of the URLs whose host has one (the address given, then the page's final address). */
export function siteRuleFor(...urls: string[]): SiteRule | null {
	for (const url of urls) {
		const host = hostOf(url);
		if (!host) continue;
		const rule = RULES.find((r) => host === r.host || host.endsWith(`.${r.host}`));
		if (rule) return rule;
	}
	return null;
}

/**
 * Reads the page with the rule for its host. Null when no rule fits, or the
 * rule finds no ingredients and no steps. Values are as the page has them:
 * `fitExtracted` makes the image absolute and fits the lengths.
 */
export function extractWithSiteRule(html: string, url: string, rule: SiteRule | null = siteRuleFor(url)): ExtractedRecipe | null {
	if (!rule) return null;
	const $ = load(html);
	const recipe = rule.read($, url);
	if (!recipe || !recipe.title) return null;
	const none = (groups: ImportedGroup[]) => groups.every((g) => g.items.length === 0);
	if (none(recipe.ingredientGroups) && none(recipe.instructionGroups)) return null;
	if (!recipe.heroImage) {
		recipe.heroImage =
			['og:image', 'og:image:url', 'twitter:image']
				.map((key) => $(`meta[property="${key}"], meta[name="${key}"]`).first().attr('content')?.trim())
				.find((v) => v) ?? null;
	}
	return recipe;
}
