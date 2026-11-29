/**
 * One `POST /api/nutrition` operation (#44), as the route runs it. The
 * estimate reads the note from the index (its own ingredient lines, recipe
 * references expanded as on the shopping list) and writes nothing. The other
 * ops change only mapping.json and the source order (`NutritionStore`).
 */
import {
	BUILTIN_GRAM_WEIGHTS,
	estimateNutrition,
	gramsOf,
	nutritionCandidates,
	type NutritionTable
} from '@dishdown/core';
import {
	PROPOSALS_PER_SOURCE,
	SEARCH_LIMIT,
	type NutritionAnswer,
	type NutritionAnswerLine,
	type NutritionOp,
	type NutritionProposal,
	type NutritionSearchAnswer,
	type NutritionSourceRef,
	type NutritionSourcesData
} from '#lib/nutrition-types.ts';
import type { RecipeIndex } from '../recipe-index.ts';
import { expandedLinesOf } from '../recipe-refs.ts';
import { NutritionError, type NutritionStore } from './nutrition-store.ts';

export interface NutritionOpStores {
	nutrition: NutritionStore;
	index: RecipeIndex;
}

export type NutritionOpAnswer = NutritionAnswer | NutritionSearchAnswer | NutritionSourcesData | { ok: true };

/** Applies `op`. Throws NutritionError for a request it refuses. */
export async function applyNutritionOp(stores: NutritionOpStores, op: NutritionOp): Promise<NutritionOpAnswer> {
	const { nutrition } = stores;
	switch (op.op) {
		case 'estimate':
			return estimate(stores, op.path);
		case 'search':
			return { candidates: await nutrition.search(op.source, op.query, SEARCH_LIMIT) };
		case 'map':
			await nutrition.map(op.key, op.source, op.id);
			return { ok: true };
		case 'unmap':
			await nutrition.unmap(op.key, op.source);
			return { ok: true };
		case 'weight':
			await nutrition.weight(op.key, op.unit, op.grams);
			return { ok: true };
		case 'sources':
			return nutrition.setOrder(op.order);
	}
}

function refOf(table: NutritionTable, id: string): NutritionSourceRef {
	return { id, title: table.title, version: table.version, attribution: table.attribution };
}

/** True when the unit is a volume: a density (g per ml) gives grams, and a mass unit is not one. */
function isVolume(unit: string): boolean {
	if (gramsOf({ name: 'x', unit, quantity: 1 }, []) !== null) return false;
	return gramsOf({ name: 'x', unit, quantity: 1 }, [{ key: 'x', unit: 'ml', grams: 1 }]) !== null;
}

export async function estimate({ nutrition, index }: NutritionOpStores, path: string): Promise<NutritionAnswer> {
	const recipe = index.byFilePath(path);
	if (!recipe) throw new NutritionError('recipeNotFound', 'This recipe is not in the index.', 404);
	const expanded = expandedLinesOf(index, recipe);
	const matcher = await nutrition.matcher();
	const result = estimateNutrition({
		lines: expanded,
		match: matcher.match,
		weights: [...matcher.weights, ...BUILTIN_GRAM_WEIGHTS],
		servings: recipe.servings
	});

	// estimateNutrition skips the lines without a name, so the rest pair up in order.
	const named = expanded.filter((l) => l.parsed.name);
	const proposals = new Map<string, NutritionProposal[]>();
	const proposalsOf = (key: string): NutritionProposal[] => {
		let list = proposals.get(key);
		if (!list) {
			list = matcher.enabled.flatMap((source) => {
				const table = matcher.table(source);
				return table ? nutritionCandidates(key, table, PROPOSALS_PER_SOURCE).map((food) => ({ source, food })) : [];
			});
			proposals.set(key, list);
		}
		return list;
	};
	const lines: NutritionAnswerLine[] = result.lines.map((line, i) => {
		const unit = (named[i]?.parsed.unit ?? '').toLowerCase();
		return { ...line, unit, volume: isVolume(unit), proposals: line.status === 'noMatch' ? proposalsOf(line.key) : [] };
	});
	const refs = (ids: readonly string[]) =>
		ids.flatMap((id) => {
			const table = matcher.table(id);
			return table ? [refOf(table, id)] : [];
		});
	return {
		servings: recipe.servings,
		total: result.total,
		perServing: result.perServing,
		incomplete: result.incomplete,
		lines,
		sources: refs(result.sources),
		enabled: refs(matcher.enabled),
		mappingInvalid: matcher.mappingInvalid
	};
}
