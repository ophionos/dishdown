// Shared helpers for the server specs. Not imported by app code.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startApp, type AppState } from './app-state.ts';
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

/**
 * Starts an app over a temp data folder that holds only the given notes
 * (path under `recipes/` -> text). Call `cleanup()` last: it closes the app
 * and removes the folder.
 */
export async function startNotesApp(
	notes: Record<string, string>,
	locale = 'pt-PT'
): Promise<{ app: AppState; dir: string; cleanup(): Promise<void> }> {
	const dir = await mkdtemp(join(tmpdir(), 'dd-notes-'));
	for (const [path, text] of Object.entries(notes)) {
		const file = join(dir, 'recipes', path);
		await mkdir(dirname(file), { recursive: true });
		await writeFile(file, text);
	}
	const app = await startApp({
		env: { DISHDOWN_DATA_DIR: dir, DISHDOWN_LOCALE: locale },
		watch: false,
		log: capturingLogger(),
		database: ':memory:'
	});
	return {
		app,
		dir,
		cleanup: async () => {
			app.close();
			await rm(dir, { recursive: true, force: true });
		}
	};
}

/** A minimal RecipeMD note: title line, then the ingredient lines. */
export function note(ingredients: string[], eol = '\n'): string {
	return ['# Nota', '', '---', '', ...ingredients, '', '---', '', '1. Misture.', ''].join(eol);
}
