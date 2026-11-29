/**
 * The nutrition tables that ship with the app (#44), by source id. They are
 * read with `fs` when an estimate needs them, never imported: a module import
 * would keep the 1.7 MB table in memory for the life of the process.
 *
 * In `vite dev` and in the specs, the URL is this source folder. In the
 * production build, the `shippedNutrition` plugin in `vite.config.ts` copies
 * each file into the server output (`build/server/nutrition/`) and rewrites
 * the URL to point there, relative to the chunk that holds this module.
 * Keep the `new URL('./data/<file>.json', import.meta.url)` form: the plugin
 * matches it.
 */
import { fileURLToPath } from 'node:url';

export const SHIPPED_TABLES: Readonly<Record<string, string>> = {
	'usda-sr': fileURLToPath(new URL('./data/usda-sr.json', import.meta.url))
};
