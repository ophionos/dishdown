// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * The pure part of zip reading. The browser unzips (fflate) and passes the
 * entries in; this drops junk and refuses a Mealie full backup.
 */
import type { FileEntry, ImportProblemCode } from "./file-import-types";

// Mealie's full backup is a version-coupled database dump, not a stable import
// target, so it is rejected up front with a pointer to the supported export.
export const FULL_BACKUP_MESSAGE =
	"This looks like a Mealie full backup, which can't be imported. Export individual recipes, or use Data Management > Export, instead.";

function isJunkEntry(path: string): boolean {
	return path.endsWith("/") || path.startsWith("__MACOSX/") || path.split("/").some((seg) => seg.startsWith("."));
}

/** `problem` is the English text; `problemCode` is the code the app translates. Both are null when the zip is fine. */
export function expandZip(
	zipName: string,
	files: Record<string, Uint8Array>,
): { entries: FileEntry[]; problem: string | null; problemCode: ImportProblemCode | null } {
	const paths = Object.keys(files).filter((p) => !isJunkEntry(p));
	if (paths.some((p) => p.split("/").pop() === "database.json")) {
		return { entries: [], problem: FULL_BACKUP_MESSAGE, problemCode: "fullBackup" };
	}
	return {
		entries: paths.map((p) => ({ path: `${zipName}/${p}`, bytes: files[p]!, fromZip: true })),
		problem: null,
		problemCode: null,
	};
}
