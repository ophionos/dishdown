/**
 * What a removal on the shopping list took away, for the text of the undo
 * toast. Pure: the page reads the list as it was before it sends the removal.
 */
import type { GroceryListData, ListOp } from '#lib/grocery-types.ts';

/** How long the page shows the Undo button. The server keeps the undo longer (`UNDO_TTL_MS`). */
export const UNDO_VISIBLE_MS = 10_000;

export type Removed =
	| { kind: 'item'; name: string }
	| { kind: 'items'; count: number }
	| { kind: 'recipe'; title: string }
	| { kind: 'plan'; meals: number };

/** True for the ops that answer with an undo id. */
export function isRemoval(op: ListOp): boolean {
	return (
		op.op === 'remove' || op.op === 'removeChecked' || op.op === 'clear' || op.op === 'removePlan' || op.op === 'removeRecipe'
	);
}

/** What `op` removes from `list`, or null for an op that is not a removal. */
export function removedWhat(op: ListOp, list: GroceryListData): Removed | null {
	switch (op.op) {
		case 'remove': {
			const item = list.items.find((i) => i.key === op.key);
			return item ? { kind: 'item', name: item.name } : { kind: 'items', count: 1 };
		}
		case 'removeChecked': {
			const keys = op.keys ? new Set(op.keys) : null;
			return itemsOf(list.items.filter((i) => i.checked && (!keys || keys.has(i.key))));
		}
		case 'clear':
			return itemsOf(list.items);
		case 'removeRecipe': {
			const recipe = list.recipes.find((r) => r.path === op.path);
			return recipe ? { kind: 'recipe', title: recipe.title } : { kind: 'items', count: 1 };
		}
		case 'removePlan':
			return { kind: 'plan', meals: list.plan.meals };
		default:
			return null;
	}
}

function itemsOf(items: GroceryListData['items']): Removed {
	return items.length === 1 ? { kind: 'item', name: items[0]!.name } : { kind: 'items', count: items.length };
}
