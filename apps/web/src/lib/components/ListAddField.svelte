<script lang="ts">
	import { fieldAfterRefusal, queueAdd } from '#lib/client/add-field.ts';
	import { matchItems } from '#lib/client/item-match.ts';
	import { t } from '#lib/i18n/use.svelte.ts';
	import Icon from './Icon.svelte';

	/**
	 * The add field of the shopping list, with the names typed before as
	 * suggestions (#35).
	 */
	let {
		frequent,
		locale,
		onadd
	}: {
		/** Names added by hand before, most often first. */
		frequent: readonly string[];
		/** The list's language. */
		locale: string;
		/** Adds the text (trimmed, not empty); true when the server took it. */
		onadd: (text: string) => Promise<boolean>;
	} = $props();

	let newItem = $state('');
	let adding = $state(false);
	// Texts submitted and not yet sent (#118). Enter clears the field at once, so
	// the next item can be typed while an add is in flight; one add at a time.
	let queue: string[] = [];

	async function addItem(event?: SubmitEvent): Promise<void> {
		event?.preventDefault();
		if (newItem.trim() === '') return;
		closeSuggestions();
		queue = queueAdd(queue, newItem);
		newItem = '';
		if (adding) return;
		adding = true;
		try {
			while (queue.length > 0) {
				const [text, ...rest] = queue;
				queue = rest;
				// A refused add (its reason is shown) gives its text back to fix.
				if (!(await onadd(text!))) newItem = fieldAfterRefusal(text!, newItem);
			}
		} finally {
			adding = false;
		}
	}

	// Suggestions of the add field (#35): names typed before, most often first
	// (ARIA combobox, list popup, as in TagInput.svelte). A pick adds the item at
	// once, after the amount typed in front of it.
	let suggestOpen = $state(false);
	let suggestActive = $state(-1);
	const suggestions = $derived(matchItems(frequent, newItem));
	const suggestShown = $derived(suggestOpen && !adding && suggestions.names.length > 0);

	function closeSuggestions(): void {
		suggestOpen = false;
		suggestActive = -1;
	}

	function pickSuggestion(name: string): void {
		newItem = suggestions.prefix + name;
		void addItem();
	}

	function addKeydown(event: KeyboardEvent): void {
		if (event.isComposing) return;
		const count = suggestions.names.length;
		if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && count > 0) {
			event.preventDefault();
			if (!suggestShown) {
				suggestOpen = true;
				suggestActive = event.key === 'ArrowDown' ? 0 : count - 1;
				return;
			}
			suggestActive = (suggestActive + (event.key === 'ArrowDown' ? 1 : -1) + count) % count;
		} else if (event.key === 'Enter' && suggestShown && suggestActive >= 0) {
			event.preventDefault();
			pickSuggestion(suggestions.names[suggestActive]!);
		} else if (event.key === 'Escape' && suggestShown) {
			event.preventDefault();
			closeSuggestions();
		}
	}
</script>

<form class="add" onsubmit={addItem}>
	<label class="visually-hidden" for="new-item">{t().list.addItem}</label>
	<div class="combo">
		<input
			id="new-item"
			type="text"
			role="combobox"
			aria-autocomplete="list"
			aria-expanded={suggestShown}
			aria-controls="new-item-list"
			aria-activedescendant={suggestShown && suggestActive >= 0 ? `new-item-opt-${suggestActive}` : undefined}
			lang={locale}
			placeholder={t().list.addItemPlaceholder}
			autocomplete="off"
			maxlength="500"
			bind:value={newItem}
			oninput={() => {
				suggestOpen = true;
				suggestActive = -1;
			}}
			onfocus={() => (suggestOpen = true)}
			onblur={closeSuggestions}
			onkeydown={addKeydown}
		/>
		{#if suggestShown}
			<ul class="suggestions" id="new-item-list" role="listbox" aria-label={t().list.itemSuggestions} lang={locale}>
				{#each suggestions.names as name, i (name)}
					<!-- mousedown, not click: a click would blur the input first and close the list. -->
					<li
						id={`new-item-opt-${i}`}
						role="option"
						aria-selected={i === suggestActive}
						class={{ active: i === suggestActive }}
						onmousedown={(event) => {
							event.preventDefault();
							pickSuggestion(name);
						}}
					>
						{#if suggestions.prefix}<span class="muted">{suggestions.prefix.trim()}</span>{/if}
						{name}
					</li>
				{/each}
			</ul>
		{/if}
	</div>
	<!-- Not disabled while adding: a disabled default button blocks Enter, which queues the next add (#118). -->
	<button type="submit" class="btn primary" disabled={newItem.trim() === ''}>
		<Icon name="plus" /> {t().list.add}
	</button>
</form>

<style>
	.add {
		display: flex;
		gap: 0.5rem;
		margin: 1.25rem 0 0.75rem;
	}

	.add .combo {
		position: relative;
		flex: 1;
		min-width: 0;
	}

	.add input {
		width: 100%;
	}

	.suggestions {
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

	.suggestions li {
		padding: 0.5rem 0.6rem;
		border-radius: var(--radius-s);
		cursor: pointer;
	}

	.suggestions li:hover,
	.suggestions li.active {
		background: var(--accent-soft);
	}

	/* eInk: --accent-soft is white, so the highlighted row needs another mark. */
	.suggestions li.active {
		outline: 1px solid var(--border-strong);
		text-decoration: underline;
	}

	.suggestions .muted {
		color: var(--text-muted);
	}

	.muted {
		color: var(--text-muted);
		font-size: 0.9rem;
	}
</style>
