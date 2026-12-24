<script lang="ts">
	// A text field that offers recipe titles as the reader types (ARIA combobox,
	// list popup). Any text is allowed: the field also takes a meal that is not a
	// recipe. Matching ignores accents (#lib/client/recipe-match.ts).
	import { onMount } from 'svelte';
	import { defaultActive, matchRecipes } from '#lib/client/recipe-match.ts';

	interface Option {
		slug: string;
		title: string;
		totalTime: number | null;
	}

	let {
		id,
		options,
		value = $bindable(''),
		lang,
		placeholder = '',
		autofocus = false
	}: {
		id: string;
		options: readonly Option[];
		value?: string;
		lang?: string;
		placeholder?: string;
		autofocus?: boolean;
	} = $props();

	let input: HTMLInputElement | undefined = $state();
	let open = $state(false);
	let active = $state(-1);

	const matches = $derived(matchRecipes(options, value));
	// Hide the list when the text already is the only match.
	const shown = $derived(
		open && matches.length > 0 && !(matches.length === 1 && matches[0]!.title === value.trim())
	);
	const listId = $derived(`${id}-list`);

	onMount(() => {
		if (autofocus) input?.focus();
	});

	function pick(option: Option): void {
		value = option.title;
		open = false;
		active = -1;
		input?.focus();
	}

	// The first match is highlighted while the text starts its title; else none.
	function resetActive(text: string): void {
		active = defaultActive(matchRecipes(options, text), text);
	}

	function minutes(n: number): string {
		return n < 60 ? `${n} min` : `${Math.floor(n / 60)}h${n % 60 === 0 ? '' : String(n % 60).padStart(2, '0')}`;
	}

	function keydown(event: KeyboardEvent): void {
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			event.preventDefault();
			if (!shown) {
				open = true;
				active = event.key === 'ArrowDown' ? 0 : matches.length - 1;
				return;
			}
			const step = event.key === 'ArrowDown' ? 1 : -1;
			active = (active + step + matches.length) % matches.length;
		} else if (event.key === 'Enter' && shown && active >= 0) {
			// Enter picks the highlighted title; the next Enter submits the form.
			// After Escape the list is closed, so Enter submits the text as typed.
			event.preventDefault();
			pick(matches[active]!);
		} else if (event.key === 'Escape' && shown) {
			// The first Escape closes only the list, not the form around it.
			event.preventDefault();
			event.stopPropagation();
			open = false;
			active = -1;
		}
	}
</script>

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
		{lang}
		{placeholder}
		autocomplete="off"
		maxlength="200"
		bind:value
		oninput={(event) => {
			open = true;
			resetActive(event.currentTarget.value);
		}}
		onfocus={() => {
			open = true;
			resetActive(value);
		}}
		onblur={() => (open = false)}
		onkeydown={keydown}
	/>
	{#if shown}
		<ul class="list" id={listId} role="listbox" {lang}>
			{#each matches as option, i (option.slug)}
				<!-- mousedown, not click: a click would blur the input first and close the list. -->
				<li
					id={`${id}-opt-${i}`}
					role="option"
					aria-selected={i === active}
					class={{ active: i === active }}
					onmousedown={(event) => {
						event.preventDefault();
						pick(option);
					}}
				>
					<span class="title">{option.title}</span>
					{#if option.totalTime}<span class="time">{minutes(option.totalTime)}</span>{/if}
				</li>
			{/each}
		</ul>
	{/if}
</div>

<style>
	.combo {
		position: relative;
		flex: 1;
		min-width: 0;
	}

	input {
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

	li {
		display: flex;
		align-items: baseline;
		gap: 0.75rem;
		padding: 0.5rem 0.6rem;
		border-radius: var(--radius-s);
		cursor: pointer;
	}

	li:hover,
	li.active {
		background: var(--accent-soft);
	}

	/* eInk: --accent-soft is white, so the highlighted row needs another mark. */
	li.active {
		outline: 1px solid var(--border-strong);
	}

	.title {
		flex: 1;
		min-width: 0;
	}

	.time {
		color: var(--text-muted);
		font-size: 0.85rem;
		white-space: nowrap;
	}
</style>
