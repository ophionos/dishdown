<script lang="ts">
	// A file input with the app's own button and text. The browser's own control
	// shows "Choose File / No file chosen" in the browser's language, not the
	// reader's (UX pass, 2026-11-28). With `droppable`, files dropped on the
	// area are taken too.
	import { currentLanguage, t } from '#lib/i18n/use.svelte.ts';
	import Icon from './Icon.svelte';

	let {
		accept,
		multiple = false,
		disabled = false,
		droppable = false,
		label,
		onfiles
	}: {
		accept: string;
		multiple?: boolean;
		disabled?: boolean;
		droppable?: boolean;
		/** The visible label above the button, if any. */
		label?: string;
		onfiles: (files: File[]) => void;
	} = $props();

	let input: HTMLInputElement | undefined = $state();
	let chosen = $state<string[]>([]);
	let over = $state(false);

	function take(files: File[]): void {
		chosen = files.map((f) => f.name);
		onfiles(files);
	}

	function drop(event: DragEvent): void {
		event.preventDefault();
		over = false;
		if (disabled) return;
		const files = Array.from(event.dataTransfer?.files ?? []);
		if (files.length === 0) return;
		take(multiple ? files : files.slice(0, 1));
	}

	const summary = $derived(
		chosen.length === 0 ? t().common.noFile : chosen.length === 1 ? chosen[0]! : t().common.filesChosen(chosen.length)
	);
</script>

<!-- The input sits inside the label: a click or Enter on the button opens the
     browser's file dialog, and screen readers name the input by the label. -->
<label
	class="picker"
	class:droppable
	class:over
	class:disabled
	lang={currentLanguage()}
	ondragover={droppable
		? (e) => {
				e.preventDefault();
				over = !disabled;
			}
		: undefined}
	ondragleave={droppable ? () => (over = false) : undefined}
	ondrop={droppable ? drop : undefined}
>
	{#if label}<span class="label">{label}</span>{/if}
	<span class="row">
		<input
			bind:this={input}
			class="visually-hidden"
			type="file"
			{accept}
			{multiple}
			{disabled}
			onchange={() => take(Array.from(input?.files ?? []))}
		/>
		<span class="btn small" aria-hidden="true"><Icon name="upload" /> {multiple ? t().common.chooseFiles : t().common.chooseFile}</span>
		<span class="name" title={chosen.join(', ')}>{summary}</span>
	</span>
	{#if droppable}<span class="drop">{t().common.dropFiles}</span>{/if}
</label>

<style>
	.picker {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		min-width: 0;
	}

	.label {
		font-weight: 600;
	}

	.row {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		min-width: 0;
	}

	.btn {
		flex: none;
	}

	.disabled .btn {
		opacity: 0.6;
		cursor: not-allowed;
	}

	/* The input is hidden, so its focus shows on the button. */
	.picker:has(input:focus-visible) .btn {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}

	.name {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--text-muted);
		font-size: 0.9rem;
	}

	.droppable {
		padding: 1rem;
		border: 2px dashed var(--border-strong);
		border-radius: var(--radius);
		background: var(--surface);
	}

	.droppable.over {
		border-color: var(--accent);
		background: var(--accent-soft);
	}

	.drop {
		color: var(--text-muted);
		font-size: 0.85rem;
	}
</style>
