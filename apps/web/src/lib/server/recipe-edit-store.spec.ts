import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SectionEdit } from '@dishdown/core';
import { MAX_PHOTO_BYTES } from '#lib/history-types.ts';
import { minutesFromText, parseCreateRequest, parseEditOp, TIME_ERRORS, UPLOAD_PATH, type CreateRequest } from '#lib/recipe-edit-types.ts';
import { startApp, type AppState } from './app-state.ts';
import { EditError, textHash } from './recipe-edit-store.ts';
import { recipePageView } from './recipe-view.ts';
import { checkRecipePath, FsRecipeStore } from './recipe-store.ts';
import { applyLinkUpdate, planLinkUpdate } from './link-update.ts';
import { NoteLocks } from './note-locks.ts';
import { capturingLogger, EXAMPLES_DATA_DIR } from './test-helpers.ts';

// Writes go to a temp copy of examples/pt-PT, never to examples/ itself.
let dir: string;
let app: AppState;
const SOPA = 'sopa-de-legumes'; // RecipeMD, CRLF on disk
const LEMON = 'lemon-yogurt-cake'; // heading format, LF
const file = (name: string) => join(dir, 'recipes', name);

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), 'dd-edit-'));
	await cp(EXAMPLES_DATA_DIR, dir, { recursive: true, filter: (src) => !src.endsWith('.db') });
	app = await startApp({ env: { DISHDOWN_DATA_DIR: dir, DISHDOWN_LOCALE: 'pt-PT' }, watch: false, log: capturingLogger(), database: ':memory:' });
});

afterEach(async () => {
	app.close();
	await rm(dir, { recursive: true, force: true });
});

async function rejects(p: Promise<unknown>): Promise<EditError> {
	try {
		await p;
	} catch (e) {
		if (e instanceof EditError) return e;
		throw e;
	}
	throw new Error('expected an EditError');
}

function ingredientsEdit(data: Awaited<ReturnType<AppState['editor']['load']>>, items: string[]): SectionEdit {
	const s = data.edit.ingredients;
	return { kind: 'ingredients', snapshot: s.snapshot, style: s.style, groups: [{ name: null, items }] };
}

describe('RecipeEditStore: structured save', () => {
	it('loads a RecipeMD note as editable sections', async () => {
		const data = await app.editor.load(SOPA);
		expect(data.edit.format).toBe('recipemd');
		expect(data.edit.ingredients.status).toBe('eligible');
		expect(data.edit.steps.groups[0]!.items).toHaveLength(3);
		expect(data.markdown.includes('\r')).toBe(false);
		expect(data.folder).toBe('');
	});

	it('changes one section and a field; the rest of the file keeps its bytes and CRLF', async () => {
		const before = await readFile(file('Sopa de legumes.md'), 'utf8');
		const data = await app.editor.load(SOPA);
		const items = [...data.edit.ingredients.groups[0]!.items, '*1* nabo'];
		const result = await app.editor.apply(SOPA, { op: 'save', sections: [ingredientsEdit(data, items)], fields: { prepTime: '15' }, renameTo: null });
		expect(result.slug).toBe(SOPA);
		const after = await readFile(file('Sopa de legumes.md'), 'utf8');
		expect(after).toBe(before.replace('- Sal q.b.\r\n', '- Sal q.b.\r\n- *1* nabo\r\n').replace('totalTime: 45\r\n', 'totalTime: 45\r\nprepTime: 15\r\n'));
		const view = recipePageView(app.index, SOPA, 'pt-PT')!;
		expect(view.ingredientGroups.flatMap((g) => g.lines.map((l) => l.raw))).toContain("- *1* nabo");
	});

	it('loads the ## Notas of a CRLF note and rewrites it in place (#185)', async () => {
		const before = await readFile(file('Sopa de legumes.md'), 'utf8');
		const data = await app.editor.load(SOPA);
		expect(data.edit.notes).toMatchObject({ present: true, text: 'Esta receita está gravada com fins de linha CRLF, de propósito.' });
		const notes: SectionEdit = { kind: 'notes', snapshot: data.edit.notes.snapshot, style: { bullet: '-', ordered: false }, notesText: 'Congela bem.' };
		await app.editor.apply(SOPA, { op: 'save', sections: [notes], fields: {}, renameTo: null });
		const after = await readFile(file('Sopa de legumes.md'), 'utf8');
		expect(after).toBe(before.replace('Esta receita está gravada com fins de linha CRLF, de propósito.', 'Congela bem.'));
		expect(after.match(/^## Not/gm)).toHaveLength(1);
	});

	it('refuses a save when the section changed on disk since load (409)', async () => {
		const data = await app.editor.load(SOPA);
		const path = file('Sopa de legumes.md');
		await writeFile(path, (await readFile(path, 'utf8')).replace('*1* cenoura', '*2* cenouras'));
		await app.index.sync();
		const e = await rejects(app.editor.apply(SOPA, { op: 'save', sections: [ingredientsEdit(data, ['x'])], fields: {}, renameTo: null }));
		expect(e.status).toBe(409);
		expect(e.code).toBe('conflict');
		expect(await readFile(path, 'utf8')).toContain('*2* cenouras');
	});

	it('runs in the same queue as the cook history', async () => {
		const data = await app.editor.load(SOPA);
		const [, saved] = await Promise.all([
			app.history.apply(SOPA, { op: 'add', date: '2026-11-09', note: '', photo: null }, null),
			app.editor.apply(SOPA, { op: 'save', sections: [ingredientsEdit(data, ['*1* tudo'])], fields: {}, renameTo: null })
		]);
		expect(saved.slug).toBe(SOPA);
		const text = await readFile(file('Sopa de legumes.md'), 'utf8');
		expect(text).toContain('cookedCount: 1');
		expect(text).toContain('- *1* tudo\r\n');
	});
});

describe('RecipeEditStore: Markdown save', () => {
	it('writes the text, keeps CRLF, and refuses a stale base', async () => {
		const data = await app.editor.load(SOPA);
		const text = data.markdown.replace('Esta receita', 'Esta sopa');
		await app.editor.apply(SOPA, { op: 'markdown', base: data.base, text, renameTo: null });
		const after = await readFile(file('Sopa de legumes.md'), 'utf8');
		expect(after).toBe(text.replace(/\n/g, '\r\n'));
		const e = await rejects(app.editor.apply(SOPA, { op: 'markdown', base: data.base, text, renameTo: null }));
		expect(e.status).toBe(409);
		expect(e.code).toBe('conflict');
		expect(textHash(after)).not.toBe(data.base);
	});

	it('refuses frontmatter that is not valid YAML', async () => {
		const data = await app.editor.load(LEMON);
		const e = await rejects(app.editor.apply(LEMON, { op: 'markdown', base: data.base, text: `---\ntags: [a\n---\n`, renameTo: null }));
		expect(e.status).toBe(400);
		expect(e.code).toBe('frontmatterInvalid');
		expect(typeof e.params?.['detail']).toBe('string');
	});
});

describe('RecipeEditStore: rename', () => {
	it('moves the file and the plan and list rows, and answers the new slug', async () => {
		const { almoco } = { almoco: app.plan.mealTypes()[0]!.id };
		app.plan.apply({ op: 'addEntry', date: '2026-11-10', mealTypeId: almoco, slug: SOPA, label: null, scale: 1 }, null);
		app.plan.apply({ op: 'addToList', from: '2026-11-10', to: '2026-11-10' }, null);
		const firstKey = app.grocery.list().items[0]!.key;
		app.grocery.apply({ op: 'check', key: firstKey, checked: true }, null);
		const data = await app.editor.load(SOPA);
		const result = await app.editor.apply(SOPA, { op: 'save', sections: [], fields: {}, renameTo: 'Sopa da avó' });
		expect(result.slug).toBe('sopa-da-avo');
		expect(existsSync(file('Sopa de legumes.md'))).toBe(false);
		// Only the # Title line changes (#93); the rest keeps its bytes and CRLF.
		const renamed = data.markdown.replace('\n# Sopa de legumes\n', '\n# Sopa da avó\n');
		expect(renamed).not.toBe(data.markdown);
		expect(await readFile(file('Sopa da avó.md'), 'utf8')).toBe(renamed.replace(/\n/g, '\r\n'));
		const week = app.plan.week('2026-11-09');
		const entry = week.days.flatMap((d) => d.entries)[0]!;
		expect(entry.recipe).toMatchObject({ title: 'Sopa da avó', path: 'Sopa da avó.md', slug: 'sopa-da-avo' });
		const list = app.grocery.list();
		expect(list.items.find((i) => i.key === firstKey)?.checked).toBe(true);
		expect(JSON.stringify(list)).not.toContain('Sopa de legumes');
	});

	it('refuses a name that another recipe has (409) and changes nothing, so another name works', async () => {
		const before = await readFile(file('Sopa de legumes.md'), 'utf8');
		const data = await app.editor.load(SOPA);
		const edit = ingredientsEdit(data, ['*1* só isto']);
		const e = await rejects(app.editor.apply(SOPA, { op: 'save', sections: [edit], fields: {}, renameTo: 'Lemon Yogurt Cake' }));
		expect(e.status).toBe(409);
		expect(e.message).toContain('Nothing was saved');
		// A taken name is not a conflict: the page must not offer "reload".
		expect(e.code).toBe('nameTaken');
		expect(await readFile(file('Lemon Yogurt Cake.md'), 'utf8')).not.toContain('só isto');
		expect(await readFile(file('Sopa de legumes.md'), 'utf8')).toBe(before);
		const ok = await app.editor.apply(SOPA, { op: 'save', sections: [edit], fields: {}, renameTo: 'Sopa simples' });
		expect(ok.slug).toBe('sopa-simples');
		expect(await readFile(file('Sopa simples.md'), 'utf8')).toContain('- *1* só isto\r\n');
	});

	it('allows a change of letter case only', async () => {
		const result = await app.editor.apply(SOPA, { op: 'save', sections: [], fields: {}, renameTo: 'Sopa De Legumes' });
		expect(result.slug).toBe(SOPA);
		expect(app.index.bySlug(SOPA)!.title).toBe('Sopa De Legumes');
		expect(await readFile(file('Sopa De Legumes.md'), 'utf8')).toContain('\r\n# Sopa De Legumes\r\n');
	});

	it('shows one title on the page after a rename (#93)', async () => {
		await app.editor.apply(SOPA, { op: 'save', sections: [], fields: {}, renameTo: 'Sopa da avó' });
		const view = recipePageView(app.index, 'sopa-da-avo', 'pt-PT')!;
		expect(JSON.stringify(view)).not.toContain('Sopa de legumes');
	});

	it('keeps a heading that is not the old title', async () => {
		const path = file('Sopa de legumes.md');
		const before = await readFile(path, 'utf8');
		await writeFile(path, before.replace('# Sopa de legumes', '# A sopa da casa'));
		await app.index.sync();
		const data = await app.editor.load(SOPA);
		await app.editor.apply(SOPA, { op: 'save', sections: [], fields: {}, renameTo: 'Sopa da avó' });
		expect(await readFile(file('Sopa da avó.md'), 'utf8')).toBe(data.markdown.replace(/\n/g, '\r\n'));
	});
});

describe('RecipeEditStore: rename updates links (#127)', () => {
	const ARROZ = 'arroz-de-tomate-com-ovo';
	const DOCE = join('Sobremesas', 'Arroz doce rápido.md');
	const rename = (updateLinks: boolean) =>
		app.editor.apply(ARROZ, { op: 'save', sections: [], fields: {}, renameTo: 'Arroz de tomate', updateLinks });

	it('rewrites the links in other recipes, pantry.md, a note in another folder and the note itself; not in trash/', async () => {
		const doce = await readFile(file(DOCE), 'utf8');
		const lemon = await readFile(file('Lemon Yogurt Cake.md'), 'utf8');
		// A CRLF note with a link in a fenced block (kept) and a Markdown link (rewritten, still encoded).
		const menu = '# Menu\r\n\r\n- [[arroz de tomate com ovo|o arroz]]\r\n```\r\n[[Arroz de tomate com ovo]]\r\n```\r\n[a](Arroz%20de%20tomate%20com%20ovo.md)';
		await writeFile(file('Menu.md'), menu);
		await writeFile(join(dir, 'pantry.md'), '# Despensa\n\n- 1 kg arroz [[Arroz de tomate com ovo]]\n');
		await mkdir(join(dir, 'notas'), { recursive: true });
		await writeFile(join(dir, 'notas', 'Semana.md'), 'Segunda: [[Arroz de tomate com ovo]]\r\n');
		await mkdir(join(dir, 'trash', 'x'), { recursive: true });
		await writeFile(join(dir, 'trash', 'x', 'Velho.md'), '[[Arroz de tomate com ovo]]\n');
		await app.index.sync();
		const own = await readFile(file('Arroz de tomate com ovo.md'), 'utf8');
		await writeFile(file('Arroz de tomate com ovo.md'), own + 'Ver [[Arroz de tomate com ovo#Notas]].\n');
		await app.index.sync();

		const preview = await app.editor.previewLinks(ARROZ, 'Arroz de tomate');
		expect(preview).toEqual({ notes: 5, lines: 6, skipped: [], unresolved: [] });

		const result = await rename(true);
		expect(result).toEqual({ slug: 'arroz-de-tomate', links: { notes: 5, lines: 6, skipped: [], unresolved: [] } });
		expect(await readFile(file(DOCE), 'utf8')).toBe(doce.replace('[[Arroz de tomate com ovo]]', '[[Arroz de tomate]]'));
		expect(await readFile(file('Lemon Yogurt Cake.md'), 'utf8')).toBe(lemon.replace('[[Arroz de tomate com ovo]]', '[[Arroz de tomate]]'));
		expect(await readFile(file('Menu.md'), 'utf8')).toBe(
			'# Menu\r\n\r\n- [[Arroz de tomate|o arroz]]\r\n```\r\n[[Arroz de tomate com ovo]]\r\n```\r\n[a](Arroz%20de%20tomate.md)'
		);
		expect(await readFile(join(dir, 'pantry.md'), 'utf8')).toBe('# Despensa\n\n- 1 kg arroz [[Arroz de tomate]]\n');
		expect(await readFile(join(dir, 'notas', 'Semana.md'), 'utf8')).toBe('Segunda: [[Arroz de tomate]]\r\n');
		expect(await readFile(join(dir, 'trash', 'x', 'Velho.md'), 'utf8')).toBe('[[Arroz de tomate com ovo]]\n');
		expect(await readFile(file('Arroz de tomate.md'), 'utf8')).toContain('Ver [[Arroz de tomate#Notas]].\n');
		// The page reads the rewritten link: the wikilink resolves to the renamed recipe.
		const view = recipePageView(app.index, 'lemon-yogurt-cake', 'pt-PT')!;
		expect(JSON.stringify(view)).not.toContain('Arroz de tomate com ovo');
	});

	it('changes no other note without updateLinks', async () => {
		const doce = await readFile(file(DOCE), 'utf8');
		const result = await rename(false);
		expect(result).toEqual({ slug: 'arroz-de-tomate' });
		expect(await readFile(file(DOCE), 'utf8')).toBe(doce);
		expect(parseEditOp({ op: 'save', sections: [], fields: {}, renameTo: null, updateLinks: true })).toEqual({
			op: 'save',
			sections: [],
			fields: {},
			renameTo: null
		});
		expect(typeof parseEditOp({ op: 'save', sections: [], fields: {}, renameTo: 'X', updateLinks: 'yes' })).toBe('string');
	});

	it('leaves a link that could name two notes and lists it', async () => {
		await mkdir(file('Outras'), { recursive: true });
		await writeFile(file(join('Outras', 'Arroz de tomate com ovo.md')), '# Outro\n');
		await app.index.sync();
		const lemon = await readFile(file('Lemon Yogurt Cake.md'), 'utf8');
		const result = await rename(true);
		expect(await readFile(file('Lemon Yogurt Cake.md'), 'utf8')).toBe(lemon);
		expect(result.slug).toBe('arroz-de-tomate');
		expect((result as { links: { unresolved: { path: string }[] } }).links.unresolved.map((u) => u.path)).toEqual([
			'recipes/Lemon Yogurt Cake.md',
			'recipes/Sobremesas/Arroz doce rápido.md'
		]);
	});

	it('skips a note that changed after the scan', async () => {
		const plan = await planLinkUpdate(dir, 'Arroz de tomate com ovo.md', 'Arroz de tomate.md');
		expect(plan.notes.map((n) => n.path)).toEqual(['recipes/Lemon Yogurt Cake.md', 'recipes/Sobremesas/Arroz doce rápido.md']);
		await writeFile(file('Lemon Yogurt Cake.md'), (await readFile(file('Lemon Yogurt Cake.md'), 'utf8')) + '\nMais.\n');
		const result = await applyLinkUpdate(plan, '', { locks: new NoteLocks(), store: new FsRecipeStore(join(dir, 'recipes')), dataDir: dir, afterDataNote: async () => undefined });
		expect(result).toEqual({ notes: 1, lines: 1, skipped: ['recipes/Lemon Yogurt Cake.md'], unresolved: [] });
		expect(await readFile(file('Lemon Yogurt Cake.md'), 'utf8')).toContain('[[Arroz de tomate com ovo]]');
		expect(await readFile(file(DOCE), 'utf8')).toContain('[[Arroz de tomate]]');
	});
});

describe('RecipeEditStore: delete', () => {
	it('moves the note to trash/, keeps plan and list rows as missing, and the note can come back', async () => {
		const almoco = app.plan.mealTypes()[0]!.id;
		app.plan.apply({ op: 'addEntry', date: '2026-11-10', mealTypeId: almoco, slug: SOPA, label: null, scale: 1 }, null);
		app.plan.apply({ op: 'addToList', from: '2026-11-10', to: '2026-11-10' }, null);
		const before = await readFile(file('Sopa de legumes.md'), 'utf8');
		const data = await app.editor.load(SOPA);

		const result = await app.editor.apply(SOPA, { op: 'delete', base: data.base, renameTo: null });
		expect(result.slug).toBeNull();
		expect(result).toMatchObject({ trash: expect.stringMatching(/^trash\/[0-9TZ-]+\/Sopa de legumes\.md$/) });
		expect(existsSync(file('Sopa de legumes.md'))).toBe(false);
		const trashed = join(dir, ...(result as { trash: string }).trash.split('/'));
		expect(await readFile(trashed, 'utf8')).toBe(before);
		expect(app.index.bySlug(SOPA)).toBeUndefined();

		// The plan entry stays, without a recipe page to link to.
		const entry = app.plan.week('2026-11-09').days.flatMap((d) => d.entries)[0]!;
		expect(entry.recipe).toMatchObject({ path: 'Sopa de legumes.md', slug: null });
		expect(app.grocery.list().items.length).toBeGreaterThan(0);

		// Put back by hand: the index finds it again under its old slug.
		await writeFile(file('Sopa de legumes.md'), before);
		await app.index.sync();
		expect(app.index.bySlug(SOPA)?.path).toBe('Sopa de legumes.md');
	});

	it('refuses a stale base (409 conflict) and keeps the note', async () => {
		const data = await app.editor.load(LEMON);
		await app.editor.apply(LEMON, { op: 'markdown', base: data.base, text: data.markdown + '\nMais uma linha.\n', renameTo: null });
		const e = await rejects(app.editor.apply(LEMON, { op: 'delete', base: data.base, renameTo: null }));
		expect(e.status).toBe(409);
		expect(e.code).toBe('conflict');
		expect(existsSync(file('Lemon Yogurt Cake.md'))).toBe(true);
		expect(existsSync(join(dir, 'trash'))).toBe(false);
	});

	it('validates the op: a base is needed, and a new name is refused', () => {
		const base = 'a'.repeat(64);
		expect(parseEditOp({ op: 'delete', base, renameTo: null })).toEqual({ op: 'delete', base, renameTo: null });
		expect(typeof parseEditOp({ op: 'delete', base: 'x' })).toBe('string');
		expect(typeof parseEditOp({ op: 'delete', base, renameTo: 'Outro' })).toBe('string');
	});
});

describe('RecipeEditStore: create', () => {
	const req = (over: Partial<CreateRequest> = {}): CreateRequest => ({
		title: 'Bolo de bolacha',
		folder: 'Sobremesas',
		recipeMd: true,
		description: 'Para os anos.',
		servings: '8',
		prepTime: '30',
		cookTime: '',
		totalTime: '',
		ingredients: [{ name: null, items: ['*200 g* de bolacha Maria'] }],
		steps: [{ name: null, items: ['Molhe a bolacha.', 'Monte o bolo.'] }],
		notes: 'Fica melhor no dia seguinte.',
		sourceUrl: '',
		image: '',
		calories: null,
		protein: null,
		fat: null,
		carbs: null,
		tags: [],
		...over
	});

	it('writes the tags as a block list, without repeats, and the edit form reads them back', async () => {
		const { slug } = await app.editor.create(req({ tags: ['Dessert', 'dessert', 'Vegan'] }));
		const text = await readFile(file('Sobremesas/Bolo de bolacha.md'), 'utf8');
		expect(text).toMatch(/^tags:\r?\n {2}- Dessert\r?\n {2}- Vegan\r?\n/m);
		expect((await app.editor.load(slug)).edit.tags).toEqual(['Dessert', 'Vegan']);
	});

	it('writes the documented note shape from pasted text (#97)', async () => {
		await app.editor.create(
			req({
				title: 'Bolachas de aveia',
				description: '',
				servings: '',
				prepTime: '',
				notes: '',
				ingredients: [{ name: null, items: ['200 g de flocos de aveia', '100 g de manteiga', 'Sal q.b.'] }],
				tags: ['Dessert']
			})
		);
		const text = await readFile(file('Sobremesas/Bolachas de aveia.md'), 'utf8');
		expect(text).toMatch(/^---\ntags:\n {2}- Dessert\ncreated: \d{4}-\d\d-\d\d \d\d:\d\d\n---\n\n# Bolachas de aveia\n/);
		expect(text).toContain('\n- *200 g* de flocos de aveia\n- *100 g* de manteiga\n- Sal q.b.\n');
	});

	it('writes prepTime and a quoted servings, not prep or empty keys (#97)', async () => {
		await app.editor.create(req());
		const text = await readFile(file('Sobremesas/Bolo de bolacha.md'), 'utf8');
		expect(text).toContain('\nservings: "8"\nprepTime: 30\ncreated: ');
		expect(text).not.toMatch(/^(prep|cook|total|type|allergens|calories):/m);
	});

	it('writes no tags key when there are no tags', async () => {
		await app.editor.create(req());
		expect(await readFile(file('Sobremesas/Bolo de bolacha.md'), 'utf8')).not.toContain('tags:');
	});

	it('writes a RecipeMD note that the index reads as a recipe', async () => {
		const { slug } = await app.editor.create(req());
		expect(slug).toBe('sobremesas-bolo-de-bolacha');
		const view = recipePageView(app.index, slug, 'pt-PT')!;
		expect(view.ingredientGroups[0]!.lines[0]!.parsed?.name).toBe('bolacha maria');
		expect(view.instructionGroups.flatMap((g) => g.steps)).toHaveLength(2);
		const text = await readFile(file('Sobremesas/Bolo de bolacha.md'), 'utf8');
		expect(text).toContain('# Bolo de bolacha\n');
		// The locale's word (#185).
		expect(text).toContain('\n## Notas\n\nFica melhor no dia seguinte.\n');
		expect(text).not.toContain('## Notes');
		const edit = await app.editor.load(slug);
		expect(edit.edit.format).toBe('recipemd');
		expect(edit.edit.prepTime).toBe('30');
	});

	it('writes a heading note when RecipeMD is off, in a new folder', async () => {
		const { slug } = await app.editor.create(req({ recipeMd: false, folder: 'Doces/Bolos' }));
		expect(slug).toBe('doces-bolos-bolo-de-bolacha');
		const text = await readFile(file('Doces/Bolos/Bolo de bolacha.md'), 'utf8');
		expect(text).toContain('## Ingredients\n\n- *200 g* de bolacha Maria\n');
		expect((await app.editor.load(slug)).edit.format).toBe('heading');
	});

	it('never overwrites a note (409)', async () => {
		const before = await readFile(file('Lemon Yogurt Cake.md'), 'utf8');
		const e = await rejects(app.editor.create(req({ title: 'Lemon Yogurt Cake', folder: '' })));
		expect(e.status).toBe(409);
		expect(await readFile(file('Lemon Yogurt Cake.md'), 'utf8')).toBe(before);
	});

	it('refuses a folder that climbs out or is hidden', async () => {
		for (const folder of ['../x', '.obsidian', 'a/../../b', 'con']) {
			const e = await rejects(app.editor.create(req({ folder })));
			expect(e.status).toBe(400);
		}
	});

	it('lists the folders', () => {
		expect(app.editor.folders()).toEqual(['', 'Sobremesas']);
	});
});

describe('file import: uploaded images and numbered names', () => {
	const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
	const req = (over: Partial<CreateRequest> = {}): CreateRequest => ({
		tags: [],
		title: 'Bolo importado',
		folder: '',
		recipeMd: true,
		description: '',
		servings: '',
		prepTime: '',
		cookTime: '',
		totalTime: '',
		ingredients: [{ name: null, items: ['*1* ovo'] }],
		steps: [{ name: null, items: ['Misture.'] }],
		notes: '',
		sourceUrl: '',
		image: '',
		calories: null,
		protein: null,
		fat: null,
		carbs: null,
		...over
	});

	it('saves an upload under images/imported with a server-made name', async () => {
		const { path } = await app.editor.saveUpload(JPEG, 'image/jpeg', 'Bolo de Maçã!');
		expect(path).toMatch(UPLOAD_PATH);
		expect(path.startsWith('images/imported/bolo-de-maca-')).toBe(true);
		expect(new Uint8Array(await readFile(join(dir, ...path.split('/'))))).toEqual(JPEG);
	});

	it('refuses bytes that are not a JPEG, WebP or PNG, and a file that is too large', async () => {
		expect((await rejects(app.editor.saveUpload(new TextEncoder().encode('<svg/>'), 'image/jpeg', 'x'))).status).toBe(415);
		expect((await rejects(app.editor.saveUpload(JPEG, 'image/png', 'x'))).status).toBe(415);
		expect((await rejects(app.editor.saveUpload(JPEG, 'image/png', 'x'))).code).toBe('uploadType');
		expect((await rejects(app.editor.saveUpload(new Uint8Array(0), 'image/jpeg', 'x'))).status).toBe(400);
		const big = new Uint8Array(MAX_PHOTO_BYTES + 1);
		big.set(JPEG);
		expect((await rejects(app.editor.saveUpload(big, 'image/jpeg', 'x'))).status).toBe(413);
	});

	it('uses a title that has no letters for the name', async () => {
		const { path } = await app.editor.saveUpload(JPEG, 'image/jpeg', '???');
		expect(path).toMatch(UPLOAD_PATH);
	});

	it('creates a note with the uploaded image in the same form as a saved URL image', async () => {
		const { path } = await app.editor.saveUpload(JPEG, 'image/jpeg', 'Bolo importado');
		const result = await app.editor.create(req({ image: path }));
		expect(result).toEqual({ slug: 'bolo-importado', title: 'Bolo importado' });
		expect(app.index.bySlug(result.slug)!.heroValue).toBe(path);
		expect(await readFile(file('Bolo importado.md'), 'utf8')).toContain(`image: ${path}`);
		expect(existsSync(join(dir, ...path.split('/')))).toBe(true);
	});

	it('answers 400 when the uploaded file is not there, and writes nothing', async () => {
		const e = await rejects(app.editor.create(req({ image: 'images/imported/gone-abc123.jpg' })));
		expect(e.status).toBe(400);
		expect([e.code, e.params]).toEqual(['uploadMissing', { what: 'image' }]);
		expect(existsSync(file('Bolo importado.md'))).toBe(false);
	});

	it('numbers a taken name: (2), then (3), and the title and the file agree', async () => {
		const a = await app.editor.create(req({ title: 'Lemon Yogurt Cake', ifTaken: 'number' }));
		expect(a.title).toBe('Lemon Yogurt Cake (2)');
		expect(existsSync(file('Lemon Yogurt Cake (2).md'))).toBe(true);
		const b = await app.editor.create(req({ title: 'Lemon Yogurt Cake', ifTaken: 'number' }));
		expect(b.title).toBe('Lemon Yogurt Cake (3)');
		expect(b.slug).not.toBe(a.slug);
		expect(app.index.bySlug(b.slug)!.title).toBe('Lemon Yogurt Cake (3)');
		expect(await readFile(file('Lemon Yogurt Cake (3).md'), 'utf8')).toContain('# Lemon Yogurt Cake (3)\n');
	});

	it('does not number a free name, and counts a CRLF note as taken', async () => {
		expect((await app.editor.create(req({ title: 'Prato livre', ifTaken: 'number' }))).title).toBe('Prato livre');
		expect((await app.editor.create(req({ title: 'Sopa de legumes', ifTaken: 'number' }))).title).toBe('Sopa de legumes (2)');
	});

	it('gives two parallel creates two different names', async () => {
		const [a, b] = await Promise.all([
			app.editor.create(req({ title: 'Lemon Yogurt Cake', ifTaken: 'number' })),
			app.editor.create(req({ title: 'Lemon Yogurt Cake', ifTaken: 'number' }))
		]);
		expect([a.title, b.title].sort()).toEqual(['Lemon Yogurt Cake (2)', 'Lemon Yogurt Cake (3)']);
	});

	it('stops numbering at 99 with a 409', async () => {
		for (let n = 2; n <= 99; n++) await writeFile(file(`Cheio (${n}).md`), '# x\n');
		await writeFile(file('Cheio.md'), '# x\n');
		await app.index.sync();
		const e = await rejects(app.editor.create(req({ title: 'Cheio', ifTaken: 'number' })));
		expect(e.status).toBe(409);
	});

	it('refuses a taken name by default (409) and deletes the upload', async () => {
		const { path } = await app.editor.saveUpload(JPEG, 'image/jpeg', 'Lemon');
		const e = await rejects(app.editor.create(req({ title: 'Lemon Yogurt Cake', image: path })));
		expect(e.status).toBe(409);
		expect(existsSync(join(dir, ...path.split('/')))).toBe(false);
	});

	it('keeps an upload that another note refers to', async () => {
		const { path } = await app.editor.saveUpload(JPEG, 'image/jpeg', 'Bolo');
		await app.editor.create(req({ image: path }));
		await rejects(app.editor.create(req({ image: path })));
		expect(existsSync(join(dir, ...path.split('/')))).toBe(true);
	});

	it('validates the new request fields', () => {
		const base = { title: 'X', recipeMd: true };
		expect(parseCreateRequest({ ...base })).toMatchObject({ ifTaken: 'refuse', image: '' });
		expect(parseCreateRequest({ ...base, ifTaken: 'number' })).toMatchObject({ ifTaken: 'number' });
		expect(typeof parseCreateRequest({ ...base, ifTaken: 'overwrite' })).toBe('string');
		expect(parseCreateRequest({ ...base, image: 'images/imported/a-b1.png' })).toMatchObject({ image: 'images/imported/a-b1.png' });
		for (const bad of ['images/imported/../x.png', 'images/other/a.png', 'images/imported/A.png', 'images/imported/a.gif', '/images/imported/a.png']) {
			expect(typeof parseCreateRequest({ ...base, image: bad })).toBe('string');
		}
		expect(parseCreateRequest({ ...base, image: 'https://example.com/a.jpg' })).toMatchObject({ image: 'https://example.com/a.jpg' });
	});
});

const createReq = (): CreateRequest => ({
	tags: [],
	title: 'Bolo',
	folder: '',
	recipeMd: true,
	description: '',
	servings: '',
	prepTime: '',
	cookTime: '',
	totalTime: '',
	ingredients: [{ name: null, items: ['*1* ovo'] }],
	steps: [{ name: null, items: ['Misture.'] }],
	notes: '',
	sourceUrl: '',
	image: '',
	calories: null,
	protein: null,
	fat: null,
	carbs: null
});

describe('request validation', () => {
	it('refuses an item with a line break, which would write extra lines', () => {
		const op = parseEditOp({
			op: 'save',
			sections: [{ kind: 'ingredients', snapshot: null, style: { bullet: '-', ordered: false }, groups: [{ name: null, items: ['a\n## Hack'] }] }],
			fields: {},
			renameTo: null
		});
		expect(typeof op).toBe('string');
	});

	it('keeps notes text that starts like an error message', () => {
		const op = parseEditOp({
			op: 'save',
			sections: [{ kind: 'notes', snapshot: null, style: { bullet: '-', ordered: false }, notesText: 'The notes are short.' }],
			fields: {},
			renameTo: null
		});
		expect(op).toMatchObject({ sections: [{ notesText: 'The notes are short.' }] });
	});

	it('refuses a bad base, a bad op and a non-numeric nutrition value', () => {
		expect(typeof parseEditOp({ op: 'markdown', base: 'x', text: '', renameTo: null })).toBe('string');
		expect(typeof parseEditOp({ op: 'delete' })).toBe('string');
		expect(typeof parseEditOp({ op: 'save', sections: [], fields: { nutrition: { caloriesProperty: 'lots' } } })).toBe('string');
	});

	it('writes edited time fields as minutes and refuses text that is not a duration', () => {
		// "1h30" was written as is, and the recipe page read it as 1 minute.
		const save = (fields: Record<string, string>) => parseEditOp({ op: 'save', sections: [], fields, renameTo: null });
		expect(save({ prepTime: '1h30', cookTime: '45 min', totalTime: '' })).toMatchObject({
			fields: { prepTime: '90', cookTime: '45', totalTime: '' }
		});
		expect(save({ prepTime: 'abc' })).toBe(TIME_ERRORS.prepTime);
		expect(save({ servings: '4 pessoas' })).toMatchObject({ fields: { servings: '4 pessoas' } });
	});

	it('needs a title to create', () => {
		expect(typeof parseCreateRequest({ title: ' ', recipeMd: true })).toBe('string');
		expect(parseCreateRequest({ title: 'X', recipeMd: false, folder: '/Sobremesas/' })).toMatchObject({ folder: 'Sobremesas' });
	});

	it('reads the time fields as durations and refuses text it cannot read', () => {
		const base = { title: 'X', recipeMd: false };
		const times = (text: string) => parseCreateRequest({ ...base, prepTime: text, cookTime: text, totalTime: text });
		expect(minutesFromText('45')).toBe(45);
		expect(minutesFromText('45 min')).toBe(45);
		expect(minutesFromText('1h30')).toBe(90);
		expect(minutesFromText('1 hora e 30 minutos')).toBe(90);
		expect(minutesFromText('')).toBeNull();
		expect(minutesFromText('  ')).toBeNull();
		expect(minutesFromText('0')).toBeNull();
		expect(minutesFromText('abc')).toBeUndefined();
		expect(times('')).toMatchObject({ prepTime: '' });
		expect(times('1h30')).toMatchObject({ prepTime: '1h30', cookTime: '1h30', totalTime: '1h30' });
		expect(parseCreateRequest({ ...base, cookTime: 'abc' })).toBe(TIME_ERRORS.cookTime);
		expect(parseCreateRequest({ ...base, prepTime: 'abc' })).toBe(TIME_ERRORS.prepTime);
		expect(parseCreateRequest({ ...base, totalTime: 'abc' })).toBe(TIME_ERRORS.totalTime);
	});

	it('writes "1h30" as 90 minutes, not 1', async () => {
		await app.editor.create({ ...createReq(), title: 'Tempo', folder: '', prepTime: '1h30', cookTime: '45 min', totalTime: '' });
		const text = await readFile(file('Tempo.md'), 'utf8');
		expect(text).toMatch(/prep(Time)?: 90\b/);
		expect(text).toMatch(/cook(Time)?: 45\b/);
	});

	it('checks recipe paths', () => {
		expect(checkRecipePath('Sobremesas/Bolo.md')).toBe('Sobremesas/Bolo.md');
		for (const bad of ['a/../b.md', '.x/b.md', 'a//b.md', 'b.txt', 'a:b.md', 'nul.md', 'a /b.md']) {
			expect(() => checkRecipePath(bad)).toThrow();
		}
	});
});
