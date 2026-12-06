/**
 * One `POST /api/list` operation, as the route runs it. List ops go through
 * `GroceryStore.apply` (one SQLite transaction). Pantry ops (#33) are file
 * writes to pantry.md through the PantryStore, outside that transaction; after
 * a change the list subscribers are notified (also after "Move to aisle",
 * a write to aisles.md, #137), as for any list change, so SSE
 * and the service worker's page refresh cover them.
 */
import { PantryWriteError } from '@dishdown/core';
import { isAisleOp, isPantryOp, type AisleOp, type ListAnswer, type ListOp, type PantryOp } from '#lib/grocery-types.ts';
import type { AisleStore } from './aisle-store.ts';
import { ListOpError, type GroceryStore } from './grocery-store.ts';
import type { PantryStore } from './pantry-store.ts';

export interface ListOpStores {
	grocery: GroceryStore;
	pantry: PantryStore;
	aisles: AisleStore;
}

/** Applies `op` and answers the list after it. Throws ListOpError for a request it refuses. */
export async function applyListOp(stores: ListOpStores, op: ListOp, userId: string | null): Promise<ListAnswer> {
	if (isPantryOp(op)) return applyPantryOp(stores, op);
	if (isAisleOp(op)) return applyAisleOp(stores, op);
	const undo = stores.grocery.apply(op, userId);
	// list() is shared (#170): copy it before adding fields.
	const answer: ListAnswer = { ...stores.grocery.list() };
	if (undo) answer.undo = undo;
	return answer;
}

async function applyPantryOp({ grocery, pantry }: ListOpStores, op: PantryOp): Promise<ListAnswer> {
	let changed: boolean;
	let choices: ListAnswer['pantryChoices'] | null = null;
	let added: string[] | null = null;
	try {
		if (op.op === 'pantryAdd') {
			changed = await pantry.add(op.key);
		} else if (op.op === 'pantryAddChecked') {
			// The checked items as the list reads them now: one the pantry matches at all is skipped.
			const keys = grocery
				.list()
				.items.filter((i) => i.checked && !i.pantry)
				.map((i) => i.key);
			added = await pantry.addMany(keys);
			changed = added.length > 0;
		} else {
			const r = await pantry.remove(op.key, op.line);
			changed = r.changed;
			choices = r.choices;
		}
	} catch (e) {
		if (e instanceof PantryWriteError) {
			if (e.code === 'conflict') throw new ListOpError('conflict', e.message, 409);
			if (e.code === 'fenced') throw new ListOpError('pantryFenced', e.message);
			throw new ListOpError('badRequest', e.message);
		}
		throw e;
	}
	if (changed) grocery.notifyChanged();
	const answer: ListAnswer = { ...grocery.list() };
	if (choices) answer.pantryChoices = choices;
	if (added) answer.pantryAdded = added;
	return answer;
}

/** "Move to aisle" (#137) and "Arrange aisles" (#145): writes to aisles.md. A move goes by the key's name, so it also works for an item checked off meanwhile. */
async function applyAisleOp({ grocery, aisles }: ListOpStores, op: AisleOp): Promise<ListAnswer> {
	let changed: boolean;
	try {
		changed = op.op === 'setAisle' ? await aisles.set(op.key, op.aisle) : await aisles.arrange(op.order, op.shops ? { shops: op.shops, aisleShops: op.aisleShops ?? {} } : undefined);
	} catch (e) {
		if (e instanceof PantryWriteError) {
			if (e.code === 'conflict') throw new ListOpError('conflict', e.message, 409);
			if (e.code === 'fenced') throw new ListOpError('aislesFenced', e.message);
			throw new ListOpError('badRequest', e.message);
		}
		throw e;
	}
	if (changed) grocery.notifyChanged();
	return grocery.list();
}
