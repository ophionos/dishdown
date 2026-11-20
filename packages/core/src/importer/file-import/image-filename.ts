// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/** Recognizes image files by extension. */
const IMAGE_EXTENSIONS = ["jpg", "jpeg", "png", "webp", "gif", "avif", "bmp"];

export function imageExtensionFromFilename(name: string): string | null {
	const ext = name.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase() ?? null;
	return ext && IMAGE_EXTENSIONS.includes(ext) ? ext : null;
}
