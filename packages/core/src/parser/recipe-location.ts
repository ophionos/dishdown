// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Helpers for determining whether a file lives in the configured recipe folders
 * and whether a Boolean frontmatter property flags it as selected.
 */

// Dishdown: takes a plain path string and a plain frontmatter object instead
// of Obsidian's TFile and CachedMetadata (DESIGN.md §5).

export function fileInRecipeFolders(path: string, folders: string[]): boolean {
	if (folders.length === 0) return true;
	for (const folder of folders) {
		const base = folder.replace(/\/$/, "");
		if (path === base || path.startsWith(base + "/")) return true;
	}
	return false;
}

function looseBoolean(value: unknown): boolean {
	if (typeof value === "boolean") return value;
	if (typeof value === "number") return value !== 0;
	if (typeof value === "string") {
		const s = value.trim().toLowerCase();
		return s === "true" || s === "yes" || s === "1";
	}
	return false;
}

export function isRecipeSelected(frontmatter: Record<string, unknown> | null, property: string): boolean {
	return looseBoolean(frontmatter?.[property]);
}
