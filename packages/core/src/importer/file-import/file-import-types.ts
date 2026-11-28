// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Shared types for the file import pipeline (read, group, detect, convert, write).
 * Pure type definitions.
 */
export type ImportFormat = "mealie" | "schema-org";

export interface FileEntry {
	/** Zip entries are prefixed with the zip's name so two zips never share a folder. */
	path: string;
	bytes: Uint8Array;
	/** True for entries expanded from a zip. Only these may pick up sibling images. */
	fromZip: boolean;
}

export interface ImageAsset {
	path: string;
	bytes: Uint8Array;
}

/** One recipe's worth of input: parsed JSON plus an optional bundled image. */
export interface ImportUnit {
	/** Display name for the summary: the file path, with "#n" when a file holds several recipes. */
	label: string;
	data: unknown;
	image: ImageAsset | null;
	format: ImportFormat | null;
}

/** Why core refused a file. The app picks the text for its language from the code. */
export type ImportProblemCode = "notJson" | "fullBackup";

/**
 * Something that could not become an ImportUnit, reported with its reason.
 * `reason` is English, for logs and tests. `code` is set by core; a problem made by
 * the app (with a reason already in the page's language) has none.
 */
export interface ImportProblem {
	label: string;
	reason: string;
	code?: ImportProblemCode;
}

export type ConflictPolicy = "skip" | "keep-both";

export type ImportUnitStatus = "imported" | "skipped" | "failed";

export interface ImportUnitResult {
	label: string;
	status: ImportUnitStatus;
	title?: string;
	/** The slug of the created recipe, for a link. */
	slug?: string;
	reason?: string;
	warnings: string[];
}
