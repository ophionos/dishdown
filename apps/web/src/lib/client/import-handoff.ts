/**
 * "Review in the form": the /import page hands one recipe to /new through
 * sessionStorage (DESIGN.md §11 step 6, file import). /new reads and removes it
 * after mount. Every access is wrapped: storage can be blocked.
 */
import type { ExtractedRecipe } from '@dishdown/core';

export const HANDOFF_KEY = 'dishdown.import.handoff.v1';

function isGroups(v: unknown): boolean {
	return (
		Array.isArray(v) &&
		v.every((g) => typeof g === 'object' && g !== null && Array.isArray((g as { items?: unknown }).items) && (g as { items: unknown[] }).items.every((i) => typeof i === 'string'))
	);
}

/** The recipe in stored text, or null when the text is not a recipe of this shape. */
export function parseHandoff(raw: string | null): ExtractedRecipe | null {
	if (!raw) return null;
	try {
		const data: unknown = JSON.parse(raw);
		const r = typeof data === 'object' && data !== null ? (data as { recipe?: unknown }).recipe : null;
		if (typeof r !== 'object' || r === null) return null;
		const x = r as Record<string, unknown>;
		if (typeof x['title'] !== 'string' || typeof x['description'] !== 'string' || typeof x['sourceUrl'] !== 'string') return null;
		if (!isGroups(x['ingredientGroups']) || !isGroups(x['instructionGroups']) || !isGroups(x['notesGroups'])) return null;
		return r as ExtractedRecipe;
	} catch {
		return null;
	}
}

export function stashHandoff(storage: Storage, recipe: ExtractedRecipe): boolean {
	try {
		storage.setItem(HANDOFF_KEY, JSON.stringify({ recipe }));
		return true;
	} catch {
		return false;
	}
}

/** Reads the recipe and removes the key, so a reload of /new does not fill the form again. */
export function takeHandoff(storage: Storage): ExtractedRecipe | null {
	let raw: string | null = null;
	try {
		raw = storage.getItem(HANDOFF_KEY);
		storage.removeItem(HANDOFF_KEY);
	} catch {
		return null;
	}
	return parseHandoff(raw);
}
