// Shared helpers for the server specs. Not imported by app code.
import { fileURLToPath } from 'node:url';
import type { Logger } from './recipe-index.ts';

/** The committed sample data folder (examples/data at the repository root). */
export const EXAMPLES_DATA_DIR = fileURLToPath(new URL('../../../../../examples/data', import.meta.url));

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
