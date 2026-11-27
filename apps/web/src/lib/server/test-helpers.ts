// Shared helpers for the server specs. Not imported by app code.
import { fileURLToPath } from 'node:url';
import type { Logger } from './recipe-index.ts';

/**
 * The committed sample data folder that the server specs use (examples/pt-PT at the
 * repository root). examples/en is for `npm run dev` only; no spec depends on it.
 */
export const EXAMPLES_DATA_DIR = fileURLToPath(new URL('../../../../../examples/pt-PT', import.meta.url));

export interface CapturingLogger extends Logger {
	messages: string[];
}

/** A logger that records messages instead of printing them. */
export function capturingLogger(): CapturingLogger {
	const messages: string[] = [];
	return {
		messages,
		info: (m) => messages.push(`info: ${m}`),
		warn: (m) => messages.push(`warn: ${m}`),
		error: (m, e) => messages.push(`error: ${m} ${e instanceof Error ? e.message : String(e ?? '')}`)
	};
}
