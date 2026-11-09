// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * A recipe's cook history, stored in its frontmatter (DESIGN.md §6, §11 step
 * 6a). Ported from the plugin's src/recipe-history/cook-history.ts, with two
 * changes the user decided: a photo is a field of its entry (not an embed in
 * a generated body section), and an entry keeps the id of the user who
 * added it (§7), when there is one.
 *
 * The `cookHistory` array is the source of truth. `lastMade` and the cooked
 * count are derived from it on every write, so they never go stale. The
 * plugin's generated `## Cook History` body section, where a note has one,
 * is left as it is.
 */
import type { RecipeBoxSettings } from "../settings/settings-types";
import { getRecipeMetaAliases } from "../parser/recipe-meta-aliases";
import { setFrontmatterKeys, type FrontmatterEdits } from "../note-write/frontmatter-write";
import { parseFrontmatter } from "../frontmatter";

export const COOK_HISTORY_KEY = "cookHistory";

export interface CookHistoryEntry {
	/** Stable: edits and deletes match on it, never on the date. */
	id: string;
	/** YYYY-MM-DD. */
	date: string;
	note: string;
	/** An image path relative to the data folder (`images/cooked/...`), or null. */
	photo: string | null;
	/** The user who added it, or null (auth mode `none`). */
	by: string | null;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[A-Za-z0-9-]{1,40}$/;

export function isCookDate(value: string): boolean {
	if (!DATE.test(value)) return false;
	const d = new Date(`${value}T00:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function isCookHistoryId(value: string): boolean {
	return ID.test(value);
}

/** The plugin's id format: time in base 36, a dash, four random characters. */
export function newCookHistoryId(now: number = Date.now(), random: () => number = Math.random): string {
	return `${now.toString(36)}-${random().toString(36).slice(2, 6).padEnd(4, "0")}`;
}

function dateText(value: unknown): string | null {
	if (typeof value === "string") return value.trim();
	// A YAML 1.1 reader (Obsidian) can hand back a Date for 2026-08-01.
	if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
	return null;
}

/**
 * The entries in the frontmatter, newest first. An entry without a date is
 * skipped. An entry without an id gets one from its date and position, so it
 * can still be edited; the next write stores it.
 */
export function readCookHistory(frontmatter: Record<string, unknown>): CookHistoryEntry[] {
	const raw = frontmatter[COOK_HISTORY_KEY];
	if (!Array.isArray(raw)) return [];
	const entries: CookHistoryEntry[] = [];
	raw.forEach((item: unknown, i: number) => {
		if (typeof item !== "object" || item === null) return;
		const rec = item as Record<string, unknown>;
		const date = dateText(rec.date);
		if (!date) return;
		const id = typeof rec.id === "string" && isCookHistoryId(rec.id) ? rec.id : `d${date.replace(/-/g, "")}-${i}`;
		entries.push({
			id,
			date,
			note: typeof rec.note === "string" ? rec.note : rec.note == null ? "" : String(rec.note),
			photo: typeof rec.photo === "string" && rec.photo.trim() ? rec.photo.trim() : null,
			by: typeof rec.by === "string" && rec.by ? rec.by : null
		});
	});
	return sortCookHistory(entries);
}

/** Newest first; entries of one date keep their order. */
export function sortCookHistory(entries: readonly CookHistoryEntry[]): CookHistoryEntry[] {
	return [...entries].sort((a, b) => b.date.localeCompare(a.date));
}

/**
 * The frontmatter edits that store `entries`: the array, `lastMade` and the
 * cooked count. With no entries the three keys are removed. The count goes to
 * the alias the note already uses (`times_cooked`, ...), else to the setting.
 */
export function cookHistoryEdits(
	frontmatter: Record<string, unknown>,
	entries: readonly CookHistoryEntry[],
	settings: RecipeBoxSettings
): FrontmatterEdits {
	const sorted = sortCookHistory(entries);
	const countKey = cookedCountKey(frontmatter, settings);
	if (sorted.length === 0) {
		return { [COOK_HISTORY_KEY]: undefined, [settings.lastMadeProperty]: undefined, [countKey]: undefined };
	}
	return {
		[COOK_HISTORY_KEY]: sorted.map((e) => ({
			id: e.id,
			date: e.date,
			note: e.note,
			...(e.photo ? { photo: e.photo } : {}),
			...(e.by ? { by: e.by } : {})
		})),
		[settings.lastMadeProperty]: sorted[0]!.date,
		[countKey]: sorted.length
	};
}

/**
 * The key that holds the cooked count: the one the reader (findValue, case-
 * insensitive, first non-null alias) takes, spelled as in the note. Else the
 * setting's key.
 */
function cookedCountKey(
	frontmatter: Record<string, unknown>,
	settings: RecipeBoxSettings
): string {
	const keys = Object.keys(frontmatter);
	for (const alias of getRecipeMetaAliases(settings).cookedCount) {
		const actual = keys.find((k) => k.toLowerCase() === alias.toLowerCase());
		if (actual !== undefined && frontmatter[actual] != null) return actual;
	}
	return settings.cookedCountProperty;
}

/** The note text with its cook history replaced by `entries`. Throws FrontmatterWriteError. */
export function writeCookHistory(
	text: string,
	entries: readonly CookHistoryEntry[],
	settings: RecipeBoxSettings
): string {
	const { data, error } = parseFrontmatter(text);
	if (error) throw new Error(`The frontmatter does not parse: ${error}`);
	return setFrontmatterKeys(text, cookHistoryEdits(data, entries, settings));
}
