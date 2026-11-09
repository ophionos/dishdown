/**
 * The "Edit as Markdown" editor (DESIGN.md §11 step 6c: CodeMirror 6, loaded
 * only on the edit page). Import this module dynamically, so it stays out of
 * every other page's bundle.
 */
import { basicSetup } from 'codemirror';
import { markdown } from '@codemirror/lang-markdown';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';

export interface MarkdownEditorHandle {
	setText(text: string): void;
	focus(): void;
	destroy(): void;
}

const theme = EditorView.theme({
	'&': {
		backgroundColor: 'var(--surface)',
		color: 'var(--text)',
		border: '1px solid var(--border-strong)',
		borderRadius: 'var(--radius-s)',
		fontSize: '0.92rem'
	},
	'&.cm-focused': { outline: '2px solid var(--accent)', outlineOffset: '1px' },
	'.cm-content': { fontFamily: 'var(--font-mono, ui-monospace, monospace)', caretColor: 'var(--text)' },
	'.cm-gutters': { backgroundColor: 'var(--surface-2)', color: 'var(--text-muted)', border: 'none' },
	'.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'color-mix(in srgb, var(--accent-soft) 45%, transparent)' },
	'.cm-scroller': { minHeight: '24rem', maxHeight: '70vh' },
	'&.cm-focused .cm-selectionBackground, .cm-selectionBackground': { backgroundColor: 'var(--accent-soft)' }
});

export function createMarkdownEditor(parent: HTMLElement, text: string, onchange: (text: string) => void, label: string): MarkdownEditorHandle {
	const view = new EditorView({
		parent,
		state: EditorState.create({
			doc: text,
			extensions: [
				basicSetup,
				markdown(),
				EditorView.lineWrapping,
				theme,
				EditorView.contentAttributes.of({ 'aria-label': label, spellcheck: 'true' }),
				EditorView.updateListener.of((u) => {
					if (u.docChanged) onchange(u.state.doc.toString());
				})
			]
		})
	});
	return {
		setText(next) {
			if (next !== view.state.doc.toString()) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next } });
		},
		focus: () => view.focus(),
		destroy: () => view.destroy()
	};
}
