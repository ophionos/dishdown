<script lang="ts">
	import { untrack } from 'svelte';
	import type { MarkdownEditorHandle } from '#lib/client/codemirror.ts';

	let { value = $bindable(), label }: { value: string; label: string } = $props();

	let host: HTMLDivElement | undefined = $state();
	let editor: MarkdownEditorHandle | null = null;
	let loaded = $state(false);
	let failed = $state(false);

	// CodeMirror loads after mount, in the browser only. A plain textarea is
	// shown until then, and stays when the module cannot load.
	$effect(() => {
		let cancelled = false;
		import('#lib/client/codemirror.ts')
			.then((m) => {
				if (cancelled || !host) return;
				editor = m.createMarkdownEditor(host, untrack(() => value), (text) => (value = text), untrack(() => label));
				loaded = true;
			})
			.catch(() => (failed = true));
		return () => {
			cancelled = true;
			editor?.destroy();
			editor = null;
		};
	});

	// A new value from outside (a reset) goes into the editor.
	$effect(() => {
		editor?.setText(value);
	});
</script>

<div class="md-editor" bind:this={host} hidden={!loaded}></div>
{#if !loaded}
	<textarea class="fallback" aria-label={label} spellcheck="true" bind:value></textarea>
	{#if failed}<p class="hint">The full editor could not load. You can edit the plain text.</p>{/if}
{/if}

<style>
	.fallback {
		width: 100%;
		min-height: 24rem;
		padding: 0.6rem;
		border: 1px solid var(--border-strong);
		border-radius: var(--radius-s);
		background: var(--surface);
		color: var(--text);
		font: 0.92rem/1.5 var(--font-mono, ui-monospace, monospace);
	}

	.hint {
		margin: 0.4rem 0 0;
		color: var(--text-muted);
		font-size: 0.85rem;
	}
</style>
