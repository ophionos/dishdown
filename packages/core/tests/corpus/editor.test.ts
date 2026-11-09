/**
 * Corpus check of the structured editor (DESIGN.md §11 step 6c), over the
 * local copy of the real corpus (gitignored; skipped with a warning when absent).
 *
 * Through the shipped functions, for every file:
 * - every eligible list section and the notes, saved again with the values
 *   they loaded with, give back the file byte for byte;
 * - a changed ingredient list reads back as the groups that were saved.
 * It reports how many sections are eligible, ineligible or missing.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRecipeForEdit, sectionHeadings } from '../../src/recipe-edit/load-recipe-for-edit.ts';
import { applySectionEdits, type SectionEdit } from '../../src/recipe-edit/apply-section-edits.ts';
import { parseFrontmatter } from '../../src/frontmatter.ts';
import { DEFAULT_SETTINGS } from '../../src/settings/settings-defaults.ts';

const CORPUS = fileURLToPath(new URL('../../../../fixtures/corpus/', import.meta.url));
const present = existsSync(CORPUS);
if (!present) {
	const message = `editor: SKIPPED, no corpus at ${CORPUS}.`;
	console.warn(message);
	process.stderr.write(`${message}\n`);
}

const SETTINGS = { ...DEFAULT_SETTINGS, recipeLocale: 'pt-PT' };
const H = sectionHeadings(SETTINGS);

describe.skipIf(!present)('structured editor over the corpus', () => {
	it('saves unchanged sections byte for byte', () => {
		const files = readdirSync(CORPUS).filter((f) => f.endsWith('.md'));
		const count = { ingredients: { eligible: 0, ineligible: 0, missing: 0 }, steps: { eligible: 0, ineligible: 0, missing: 0 } };
		const formats: Record<string, number> = {};
		let mixed = 0;
		let notes = 0;
		const failures: string[] = [];
		for (const f of files) {
			const text = readFileSync(join(CORPUS, f), 'utf8');
			if (text.includes('\r\n') && /(^|[^\r])\n/.test(text)) mixed++;
			const r = loadRecipeForEdit(text, parseFrontmatter(text.replace(/\r\n/g, '\n')).data, SETTINGS);
			formats[r.format] = (formats[r.format] ?? 0) + 1;
			const edits: SectionEdit[] = [];
			for (const kind of ['ingredients', 'steps'] as const) {
				const sec = r[kind];
				count[kind][sec.status]++;
				if (sec.status === 'eligible') edits.push({ kind, snapshot: sec.snapshot, style: sec.style, groups: sec.groups });
			}
			if (r.notes.present) {
				notes++;
				edits.push({ kind: 'notes', snapshot: r.notes.snapshot, style: r.steps.style, notesText: r.notes.text });
			}
			const same = applySectionEdits(text, edits, H);
			if (same.kind !== 'ok') failures.push(`${f}: conflict on an unchanged save`);
			else if (same.content !== text) failures.push(`${f}: an unchanged save changed the file`);

			if (r.ingredients.status === 'eligible') {
				const groups = [...r.ingredients.groups, { name: 'Teste', items: ['*1* item novo'] }];
				const out = applySectionEdits(text, [{ kind: 'ingredients', snapshot: r.ingredients.snapshot, style: r.ingredients.style, groups }], H);
				if (out.kind !== 'ok') failures.push(`${f}: conflict on an edit`);
				else {
					const back = loadRecipeForEdit(out.content, {}, SETTINGS);
					const names = back.ingredients.groups.map((g) => g.name);
					if (back.ingredients.status !== 'eligible' || names.at(-1) !== 'Teste') failures.push(`${f}: the edit did not read back`);
					if (text.includes('\r\n') && /(^|[^\r])\n/.test(out.content.replace(/\n$/, '')) && !/(^|[^\r])\n/.test(text)) {
						failures.push(`${f}: a CRLF file got LF lines`);
					}
				}
			}
		}
		const c = (k: 'ingredients' | 'steps') => `${count[k].eligible} eligible / ${count[k].ineligible} ineligible / ${count[k].missing} missing`;
		console.log(`editor: ${files.length} files (${JSON.stringify(formats)}), ${mixed} mixed EOL, ${notes} with notes`);
		console.log(`editor: ingredients ${c('ingredients')}; steps ${c('steps')}; ${failures.length} failures`);
		expect(failures).toEqual([]);
		expect(files.length).toBe(71);
	});
});
