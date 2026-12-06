/**
 * "Take from the pantry" after "Mark as cooked" (#132). The recipe's lines at
 * the scale cooked come from the index, as for the list (`recipeLines`), never
 * from the client. The plan and the write are core's (`planPantryUse`,
 * `takeFromPantry`); `PantryStore` runs them in the note's queue.
 */
import type { PantryUseAnswer, PantryUseOp, PantryUsePlan } from '#lib/pantry-types.ts';
import type { AppState } from './app-state.ts';
import { ListOpError, recipeLines } from './grocery-store.ts';

function linesFor(app: AppState, slug: string, scale: number) {
	const recipe = app.index.bySlug(slug);
	if (!recipe) throw new ListOpError('recipeNotFound', 'Recipe not found.', 404);
	const factor = (recipe.multiplier > 0 ? recipe.multiplier : 1) * scale;
	return recipeLines(app.index, recipe, factor, app.settings.recipeLocale);
}

/** What cooking `slug` at `scale` (the reader's scale; the note's multiplier is applied here) can take. */
export async function pantryUsePlan(app: AppState, slug: string, scale: number): Promise<PantryUsePlan> {
	return {
		rows: await app.pantry.usePlan(linesFor(app, slug, scale), app.nutrition.densityOverrides()),
		locale: app.settings.recipeLocale
	};
}

/** Applies a PantryUseOp. Throws ListOpError, or PantryWriteError from the write. Notifies the list after a change. */
export async function applyPantryUseOp(app: AppState, op: PantryUseOp): Promise<PantryUseAnswer> {
	if (op.op === 'undo') {
		await app.pantry.undoTake(op.id);
		app.grocery.notifyChanged();
		return { undo: null };
	}
	const undo = await app.pantry.take(linesFor(app, op.slug, op.scale), app.nutrition.densityOverrides(), op.kept);
	if (undo) app.grocery.notifyChanged();
	return { undo };
}
