/**
 * Recipe import into the New recipe form (from a URL and from pasted text). Import never writes a note: it answers an
 * ExtractedRecipe that the page puts into the form. The note is written by
 * the normal create, which also downloads the image (`saveImportedImage`).
 *
 * The flow follows the plugin's import-submit.ts: Instagram is refused,
 * YouTube and TikTok are read from the page's meta description with the text
 * parser, and every other page from its schema.org Recipe data. Five
 * Portuguese sites have a per-site rule (`site-rules.ts`). A page without
 * either is read as text (`pageMainText`), only when the text parser finds
 * ingredients or steps, and always with a warning.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { detectPlatform, titleToFilename } from '@dishdown/core';
import { SNIFFED_EXTENSION, sniffImage } from '../image-sniff.ts';
import { ImportError, type ImportResult } from './import-read.ts';
import { runImport } from './import-runner.ts';
import { FetchError, fetchPublic } from './safe-fetch.ts';

export type Fetcher = typeof fetchPublic;

const PAGE_ACCEPT = 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5';

/** Fetches the page here, then reads it in the import process (`import-read.ts`). */
export async function importFromUrl(raw: string, locale: string, fetcher: Fetcher = fetchPublic): Promise<ImportResult> {
	const url = raw.trim();
	if (!url) throw new ImportError('importUrlMissing', 'Enter a web address.', 400);
	if (detectPlatform(url) === 'instagram') {
		throw new ImportError('importInstagram', 'Instagram pages cannot be read. Copy the caption and use "Read text".');
	}
	let page;
	try {
		page = await fetcher(url, { accept: PAGE_ACCEPT });
	} catch (e) {
		if (e instanceof FetchError) throw new ImportError(e.code, e.message, 422, e.params);
		throw e;
	}
	return runImport({ kind: 'page', page, url, locale });
}

/** Reads a pasted text in the import process. */
export function importFromText(text: string, title: string, locale: string): Promise<ImportResult> {
	return runImport({ kind: 'text', text, title, locale });
}

/**
 * Downloads an imported recipe's image into `images/` as it is (**Decided**:
 * no resize), with a name from the title that never overwrites a file.
 * Answers the path to put in the note ("images/Bacalhau à Brás.jpg"), or null
 * when the download or the type check fails: the caller keeps the URL.
 */
export async function saveImportedImage(
	imageUrl: string,
	title: string,
	dataDir: string,
	fetcher: Fetcher = fetchPublic
): Promise<string | null> {
	let bytes: Uint8Array;
	try {
		bytes = (await fetcher(imageUrl, { accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif;q=0.9,*/*;q=0.1' })).body;
	} catch (e) {
		if (e instanceof FetchError) return null;
		throw e;
	}
	const type = sniffImage(bytes);
	if (!type) return null;
	const ext = SNIFFED_EXTENSION[type]!;
	// No leading dot (a hidden file is not indexed), and a length that every file system takes.
	const stem = titleToFilename(title).replace(/^\.+/, '').slice(0, 100).trim() || 'Recipe';
	const dir = join(dataDir, 'images');
	await mkdir(dir, { recursive: true });
	for (let n = 1; n <= 100; n++) {
		const name = `${n === 1 ? stem : `${stem} ${n}`}.${ext}`;
		try {
			await writeFile(join(dir, name), bytes, { flag: 'wx' });
			return `images/${name}`;
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
		}
	}
	return null;
}
