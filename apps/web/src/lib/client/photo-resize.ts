/**
 * Shrinks a cook photo in the browser before upload (DESIGN.md §9: resize on
 * the client, no `sharp`). The result is a JPEG under the server's limit
 * (`MAX_PHOTO_BYTES`, which matches adapter-node's default BODY_SIZE_LIMIT).
 */
import { CodedError } from '#lib/error-codes.ts';
import { MAX_PHOTO_BYTES } from '#lib/history-types.ts';

/** The size that fits `width`×`height` inside `max`×`max`, never enlarged. */
export function fitWithin(width: number, height: number, max: number): { width: number; height: number } {
	const scale = Math.min(1, max / Math.max(width, height));
	return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Tries these (longest side, JPEG quality) pairs in order until one fits. */
export const RESIZE_STEPS: readonly (readonly [number, number])[] = [
	[1600, 0.85],
	[1600, 0.72],
	[1280, 0.72],
	[1024, 0.68],
	[800, 0.62]
];

/** A JPEG of the photo under the size limit. Throws when the browser cannot read the image. */
export async function resizePhoto(file: Blob, limit: number = MAX_PHOTO_BYTES - 16 * 1024): Promise<Blob> {
	// `from-image` applies the EXIF rotation of phone photos.
	const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
	try {
		for (const [side, quality] of RESIZE_STEPS) {
			const { width, height } = fitWithin(bitmap.width, bitmap.height, side);
			const canvas = document.createElement('canvas');
			canvas.width = width;
			canvas.height = height;
			const ctx = canvas.getContext('2d');
			if (!ctx) throw new CodedError('cannotResize', 'This browser cannot resize images.');
			ctx.drawImage(bitmap, 0, 0, width, height);
			const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
			if (blob && blob.size <= limit) return blob;
		}
	} finally {
		bitmap.close();
	}
	throw new CodedError('photoTooLarge', 'The photo is still too large after resizing.');
}
