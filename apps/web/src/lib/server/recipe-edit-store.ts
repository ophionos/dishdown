/**
 * The structured editor, the Markdown editor, rename and "New recipe"
 * (DESIGN.md §11 step 6c). Every write runs in the per-note queue it shares
 * with the cook history, reads the file again in its turn and checks it
 * against what the page loaded:
 * - a structured save checks each changed section against its snapshot
 *   (core's applySectionEdits), and writes frontmatter keys in place;
 * - a Markdown save replaces the whole file, so it checks the hash of the
 *   whole file.
 * A rename (opt-in, Decided) moves the file and rewrites `recipe_path` and
 * `recipe_title` in the plan and the shopping list in one transaction. When
 * that transaction fails, the file is moved back.
 */
import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
	FrontmatterWriteError,
	applySectionEdits,
	buildRecipeNote,
	fieldEditKeyChanges,
	loadRecipeForEdit,
	parseFrontmatter,
	sectionHeadings,
	setFrontmatterKeys,
	titleToFilename,
	todayPlanDate,
	type ExtractedRecipe,
	type RecipeBoxSettings
} from '@dishdown/core';
import { CONFLICT_MESSAGE, type CreateRequest, type EditData, type EditOp, type EditResult } from '#lib/recipe-edit-types.ts';
import { transaction } from './db.ts';
import type { GroceryStore } from './grocery-store.ts';
import type { NoteLocks } from './note-locks.ts';
import type { RecipeIndex } from './recipe-index.ts';
import { checkRecipePath, RecipePathError, type RecipeStore } from './recipe-store.ts';

export class EditError extends Error {
	constructor(
		message: string,
		readonly status = 400
	) {
		super(message);
	}
}


export function textHash(text: string): string {
	return createHash('sha256').update(text, 'utf8').digest('hex');
}

const NAME_TAKEN = 'A recipe with this name already exists in that folder. Nothing was saved.';

function folderOf(path: string): string {
	const i = path.lastIndexOf('/');
	return i < 0 ? '' : path.slice(0, i);
}

function joinPath(folder: string, name: string): string {
	return folder ? `${folder}/${name}` : name;
}

function isExists(e: unknown): boolean {
	return (e as NodeJS.ErrnoException)?.code === 'EEXIST';
}

/** A number of minutes for the template, from "45" or "45 min"; null otherwise. */
function minutes(text: string): number | null {
	const m = /^\d+(?:\.\d+)?/.exec(text.trim());
	return m ? Number(m[0]) : null;
}

export class RecipeEditStore {
	constructor(
		private readonly locks: NoteLocks,
		private readonly index: RecipeIndex,
		private readonly store: RecipeStore,
		private readonly settings: RecipeBoxSettings,
		private readonly db: DatabaseSync,
		private readonly grocery: GroceryStore,
		private readonly timeZone?: string,
		/** 6d: downloads an imported image into images/; answers its note path, or null to keep the URL. */
		private readonly saveImage?: (url: string, title: string) => Promise<string | null>
	) {}

	/** The form data for the recipe with this slug, read from the file now. */
	async load(slug: string): Promise<EditData> {
		const recipe = this.index.bySlug(slug);
		if (!recipe) throw new EditError('Recipe not found.', 404);
		let text: string;
		try {
			text = await this.store.read(recipe.path);
		} catch {
			throw new EditError('Recipe not found.', 404);
		}
		const lf = text.replace(/\r\n/g, '\n');
		return {
			slug,
			path: recipe.path,
			title: recipe.title,
			folder: folderOf(recipe.path),
			base: textHash(text),
			markdown: lf,
			edit: loadRecipeForEdit(text, parseFrontmatter(lf).data, this.settings)
		};
	}

	/** Folders that hold recipes now, "" (the top) first. */
	folders(): string[] {
		const set = new Set<string>(['']);
		for (const r of this.index.all()) {
			const parts = r.path.split('/').slice(0, -1);
			for (let i = 1; i <= parts.length; i++) set.add(parts.slice(0, i).join('/'));
		}
		return [...set].sort((a, b) => a.localeCompare(b));
	}

	async apply(slug: string, op: EditOp): Promise<EditResult> {
		const recipe = this.index.bySlug(slug);
		if (!recipe) throw new EditError('Recipe not found.', 404);
		const path = recipe.path;
		const newPath = op.renameTo === null ? path : this.renamedPath(path, op.renameTo);

		let finalPath: string;
		try {
			finalPath = await this.locks.serialAll([path, newPath], async () => {
				// A taken name refuses the whole save, so nothing changes and the user can
				// pick another name. A case-only rename is the same file on Windows.
				const otherFile = newPath.toLowerCase() !== path.toLowerCase();
				if (otherFile && (await this.store.mtime(newPath)) !== null) throw new EditError(NAME_TAKEN, 409);
				let text: string;
				try {
					text = await this.store.read(path);
				} catch {
					throw new EditError('Recipe not found.', 404);
				}
				const out = op.op === 'save' ? this.applySave(text, op) : this.applyMarkdown(text, op);
				if (out !== text) await this.store.write(path, out);
				if (newPath !== path) await this.move(path, newPath);
				return newPath;
			});
		} finally {
			// Also after a failed rename: the content may be written already.
			await this.index.sync();
		}

		if (finalPath !== path) this.grocery.notifyChanged();
		const now = this.index.byFilePath(finalPath);
		if (!now) throw new EditError('The recipe was saved, but it could not be read back. Check the file.', 500);
		return { slug: now.slug };
	}

	async create(req: CreateRequest): Promise<EditResult> {
		const folder = req.folder;
		const path = joinPath(folder, `${titleToFilename(req.title)}.md`);
		try {
			checkRecipePath(path);
		} catch (e) {
			if (e instanceof RecipePathError) throw new EditError('The folder or the title has characters that a file name cannot have.');
			throw e;
		}
		// Checked before the download, so a bad name leaves no image file behind.
		await this.locks.serial(path, async () => {
			if ((await this.store.mtime(path)) !== null) throw new EditError('A recipe with this name already exists in that folder.', 409);
		});
		let heroImage: string | null = req.image || null;
		if (heroImage && this.saveImage) heroImage = (await this.saveImage(heroImage, req.title)) ?? heroImage;
		const recipe: ExtractedRecipe = {
			title: titleToFilename(req.title),
			description: req.description,
			heroImage,
			servings: req.servings || null,
			prepTime: minutes(req.prepTime),
			cookTime: minutes(req.cookTime),
			totalTime: minutes(req.totalTime),
			ingredientGroups: req.ingredients,
			instructionGroups: req.steps,
			notesGroups: [],
			sourceUrl: req.sourceUrl,
			calories: req.calories,
			protein: req.protein,
			fat: req.fat,
			carbs: req.carbs
		};
		let note = buildRecipeNote(recipe, this.settings, { useRecipeMd: req.recipeMd, today: todayPlanDate(new Date(), this.timeZone) });
		if (req.notes) note = `${note.replace(/\n*$/, '\n')}\n## ${this.settings.notesHeading}\n\n${req.notes}\n`;
		await this.locks.serial(path, async () => {
			try {
				await this.store.create(path, note);
			} catch (e) {
				if (isExists(e)) throw new EditError('A recipe with this name already exists in that folder.', 409);
				throw e;
			}
		});
		await this.index.sync();
		const now = this.index.byFilePath(path);
		if (!now) throw new EditError('The recipe was created, but it could not be read back. Check the file.', 500);
		return { slug: now.slug };
	}

	private renamedPath(path: string, title: string): string {
		const next = joinPath(folderOf(path), `${titleToFilename(title)}.md`);
		try {
			return checkRecipePath(next);
		} catch (e) {
			if (e instanceof RecipePathError) throw new EditError('The new title has characters that a file name cannot have.');
			throw e;
		}
	}

	private applySave(text: string, op: Extract<EditOp, { op: 'save' }>): string {
		const result = applySectionEdits(text, op.sections, sectionHeadings(this.settings));
		if (result.kind === 'conflict') throw new EditError(CONFLICT_MESSAGE, 409);
		const fm = parseFrontmatter(result.content.replace(/\r\n/g, '\n'));
		const changes = fieldEditKeyChanges(fm.data, this.settings, op.fields);
		if (Object.keys(changes).length === 0) return result.content;
		if (fm.error) throw new EditError('The frontmatter is not valid YAML, so the fields cannot be changed. Use "Edit as Markdown".');
		try {
			return setFrontmatterKeys(result.content, changes);
		} catch (e) {
			if (e instanceof FrontmatterWriteError) throw new EditError(`The fields could not be written: ${e.message}`);
			throw e;
		}
	}

	private applyMarkdown(text: string, op: Extract<EditOp, { op: 'markdown' }>): string {
		if (textHash(text) !== op.base) throw new EditError(CONFLICT_MESSAGE, 409);
		const parsed = parseFrontmatter(op.text);
		if (parsed.error) throw new EditError(`The frontmatter is not valid YAML: ${parsed.error}`);
		// The editor works in LF; a CRLF note stays CRLF.
		return text.includes('\r\n') ? op.text.replace(/\n/g, '\r\n') : op.text;
	}

	private async move(from: string, to: string): Promise<void> {
		try {
			await this.store.rename(from, to);
		} catch (e) {
			if (isExists(e)) throw new EditError('A recipe with this name already exists in that folder. The other changes were saved.', 409);
			throw e;
		}
		const title = to.slice(to.lastIndexOf('/') + 1).replace(/\.md$/i, '').normalize('NFC');
		try {
			transaction(this.db, () => {
				for (const table of ['plan_entry', 'grocery_contribution', 'share_link']) {
					this.db.prepare(`UPDATE ${table} SET recipe_path = ?, recipe_title = ? WHERE recipe_path = ?`).run(to, title, from);
				}
			});
		} catch (e) {
			await this.store.rename(to, from);
			throw e;
		}
	}
}
