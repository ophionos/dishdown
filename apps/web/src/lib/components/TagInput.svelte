<script lang="ts">
	// The tag field of the edit page and New recipe: chips for the chosen tags and
	// a text input that offers the known tags as the reader types (ARIA combobox,
	// list popup, as in RecipeCombobox.svelte). Enter or a comma adds the typed
	// tag; Backspace in an empty input removes the last chip. The page labels the
	// input with `for={id}`.
	import { normaliseTag } from '@dishdown/core';
	import { matchTags } from '#lib/client/tag-match.ts';
	import { t } from '#lib/i18n/use.svelte.ts';
	import { MAX_TAG, MAX_TAGS } from '#lib/recipe-edit-types.ts';

	let {
		id,
		tags = $bindable([]),
		known = [],
		lang
	}: {
		id: string;
		tags?: string[];
		/** The tags of all recipes, for the suggestions. */
		known?: readonly string[];
		lang?: string;
	} = $props();

	let input: HTMLInputElement | undefined = $state();
	let text = $state('');
	let open = $state(false);
	let active = $state(-1);
	let invalid = $state(false);

	const matches = $derived(matchTags(known, tags, text));
	const shown = $derived(open && matches.length > 0);
	const listId = $derived(`${id}-list`);
	const hintId = $derived(`${id}-hint`);
	const full = $derived(tags.length >= MAX_TAGS);

	const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

	/** Adds one tag. False when the text is not a valid tag (it stays in the input). */
	function add(raw: string): boolean {
		const tag = normaliseTag(raw);
		if (tag === null) {
			invalid = true;
			return false;
		}
		invalid = false;
		if (!full && !tags.some((x) => same(normaliseTag(x) ?? x, tag))) tags = [...tags, tag];
		return true;
	}

	function commit(): void {
		if (text.trim() === '') return;
		if (add(text)) {
			text = '';
			open = false;
			active = -1;
		}
	}

	function pick(tag: string): void {
		add(tag);
		text = '';
		open = false;
		active = -1;
		input?.focus();
	}

	function remove(index: number): void {
		tags = tags.filter((_, i) => i !== index);
		input?.focus();
	}

	function keydown(event: KeyboardEvent): void {
		if (event.isComposing) return;
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			event.preventDefault();
			if (!shown) {
				open = true;
				active = event.key === 'ArrowDown' ? 0 : matches.length - 1;
				return;
			}
			const step = event.key === 'ArrowDown' ? 1 : -1;
			active = (active + step + matches.length) % matches.length;
		} else if (event.key === 'Enter') {
			// A tag field never submits the form: Enter picks or adds.
			event.preventDefault();
			if (shown && active >= 0) pick(matches[active]!);
			else commit();
		} else if (event.key === ',') {
			event.preventDefault();
			commit();
		} else if (event.key === 'Escape' && shown) {
			// The first Escape closes only the list, not the form around it.
			event.preventDefault();
			event.stopPropagation();
			open = false;
			active = -1;
		} else if (event.key === 'Backspace' && text === '' && tags.length > 0) {
			tags = tags.slice(0, -1);
		}
	}

	// Pasted "a, b c" adds three tags; text that holds none of them stays as it is.
	function paste(event: ClipboardEvent): void {
		const pasted = event.clipboardData?.getData('text') ?? '';
		if (!/[\s,]/.test(pasted.trim())) return;
		event.preventDefault();
		for (const part of pasted.split(/[\s,]+/)) if (part !== '') add(part);
	}
</script>

<div class="tag-input">
	{#if tags.length > 0}
		<ul class="chips" {lang}>
			{#each tags as tag, i}
				<li class="chip">
					<span>{tag}</span>
					<button type="button" aria-label={t().recipeForm.removeTag(tag)} onclick={() => remove(i)}>×</button>
				</li>
			{/each}
		</ul>
	{/if}
	<div class="combo">
		<input
			bind:this={input}
			{id}
			type="text"
			role="combobox"
			aria-autocomplete="list"
			aria-expanded={shown}
			aria-controls={listId}
			aria-activedescendant={shown && active >= 0 ? `${id}-opt-${active}` : undefined}
			aria-describedby={hintId}
			aria-invalid={invalid ? 'true' : undefined}
			{lang}
			placeholder={t().recipeForm.tagPlaceholder}
			autocomplete="off"
			autocapitalize="off"
			maxlength={MAX_TAG}
			disabled={full}
			bind:value={text}
			oninput={() => {
				invalid = false;
				open = true;
				active = -1;
			}}
			onfocus={() => (open = true)}
			onblur={() => {
				open = false;
				active = -1;
			}}
			onkeydown={keydown}
			onpaste={paste}
		/>
		{#if shown}
			<ul class="list" id={listId} role="listbox" aria-label={t().recipeForm.tagSuggestions} {lang}>
				{#each matches as tag, i (tag)}
					<!-- mousedown, not click: a click would blur the input first and close the list. -->
					<li
						id={`${id}-opt-${i}`}
						role="option"
						aria-selected={i === active}
						class={{ active: i === active }}
						onmousedown={(event) => {
							event.preventDefault();
							pick(tag);
						}}
					>
						{tag}
					</li>
				{/each}
			</ul>
		{/if}
	</div>
	{#if invalid}<p class="hint" role="alert">{t().recipeForm.tagInvalid}</p>{/if}
	<p class="hint" id={hintId}>{t().recipeForm.tagHint}</p>
</div>

<style>
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.35rem;
		margin: 0 0 0.5rem;
		padding: 0;
		list-style: none;
	}

	.chip {
		display: inline-flex;
		align-items: center;
		gap: 0.2rem;
		padding: 0.1rem 0.2rem 0.1rem 0.7rem;
		border: 1px solid var(--border-strong);
		border-radius: 999px;
		background: var(--surface-2);
		font-size: 0.9rem;
		font-weight: 600;
	}

	.chip button {
		display: inline-grid;
		place-items: center;
		width: 1.5rem;
		height: 1.5rem;
		padding: 0;
		border: 0;
		border-radius: 999px;
		background: none;
		color: var(--text-muted);
		font: inherit;
		font-size: 1.1rem;
		line-height: 1;
		cursor: pointer;
	}

	.chip button:hover {
		background: var(--surface-3);
		color: var(--text);
	}

	.combo {
		position: relative;
	}

	.combo input {
		width: 100%;
	}

	.list {
		position: absolute;
		z-index: 30;
		top: calc(100% + 0.25rem);
		left: 0;
		right: 0;
		margin: 0;
		padding: 0.25rem;
		list-style: none;
		max-height: 18rem;
		overflow-y: auto;
		background: var(--surface);
		border: 1px solid var(--border-strong);
		border-radius: var(--radius);
		box-shadow: var(--shadow-l);
	}

	.list li {
		padding: 0.5rem 0.6rem;
		border-radius: var(--radius-s);
		cursor: pointer;
	}

	.list li:hover,
	.list li.active {
		background: var(--accent-soft);
	}

	/* eInk: --accent-soft is white, so the highlighted row needs another mark. */
	.list li.active {
		outline: 1px solid var(--border-strong);
		text-decoration: underline;
	}
</style>
