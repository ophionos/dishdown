/**
 * @dishdown/core: the domain logic shared by every Dishdown app.
 *
 * Placeholder for the repository scaffold (DESIGN.md §11 step 1). The parser
 * port (step 2) replaces this.
 */

/** Version of the core package. The web app reports it on GET /health. */
export const CORE_VERSION = '0.0.0';

/** Normalises line endings to LF. A pure placeholder function. */
export function toLf(text: string): string {
	return text.replace(/\r\n?/g, '\n');
}
