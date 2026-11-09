<script lang="ts">
	import { onMount } from 'svelte';
	import { formatTimeWindow } from '@dishdown/core';
	import { SUGGEST_DEFAULT_LIMIT, SUGGEST_MAX_LIMIT, type SuggestData } from '#lib/suggest-types.ts';
	import Icon from './Icon.svelte';

	let {
		date,
		mealTypeId,
		locale,
		busy,
		onpick,
		onclose
	}: {
		/** The plan slot; both null for the queue. */
		date: string | null;
		mealTypeId: number | null;
		locale: string;
		/** True while the plan page saves a change. */
		busy: boolean;
		onpick: (slug: string) => void;
		onclose: () => void;
	} = $props();

	// The mode the reader picked last, per device. The server's default applies until then.
	const MODE_KEY = 'dishdown.suggest.mode.v1';

	let data = $state<SuggestData | null>(null);
	let loading = $state(false);
	let errorMessage = $state('');
	let modeId = $state<string | null>(null);
	let limit = $state(SUGGEST_DEFAULT_LIMIT);
	let seq = 0;

	function readMode(): string | null {
		try {
			return localStorage.getItem(MODE_KEY);
		} catch {
			return null;
		}
	}

	function saveMode(id: string): void {
		try {
			localStorage.setItem(MODE_KEY, id);
		} catch {
			// Private mode or blocked storage: the choice lasts for this panel only.
		}
	}

	async function load(): Promise<void> {
		const params = new URLSearchParams({ limit: String(limit) });
		if (date !== null && mealTypeId !== null) {
			params.set('date', date);
			params.set('mealTypeId', String(mealTypeId));
		}
		if (modeId !== null) params.set('mode', modeId);
		const mine = ++seq;
		loading = true;
		errorMessage = '';
		try {
			let res: Response;
			try {
				res = await fetch(`/api/suggest?${params}`);
			} catch {
				if (mine === seq) errorMessage = 'You are offline. Suggestions need a connection.';
				return;
			}
			if (res.status === 404 && modeId !== null) {
				// The remembered mode is gone: fall back to the default.
				modeId = null;
				return load();
			}
			if (!res.ok) {
				const body = (await res.json().catch(() => null)) as { message?: string } | null;
				if (mine === seq) errorMessage = body?.message ?? `The server refused the request (HTTP ${res.status}).`;
				return;
			}
			const next = (await res.json()) as SuggestData;
			if (mine === seq) {
				data = next;
				modeId = next.modeId;
			}
		} finally {
			if (mine === seq) loading = false;
		}
	}

	function changeMode(id: string): void {
		modeId = id;
		limit = SUGGEST_DEFAULT_LIMIT;
		saveMode(id);
		void load();
	}

	function more(): void {
		limit = Math.min(SUGGEST_MAX_LIMIT, limit + SUGGEST_DEFAULT_LIMIT);
		void load();
	}

	function formatMinutes(minutes: number): string {
		const h = Math.floor(minutes / 60);
		const m = minutes % 60;
		return h === 0 ? `${m} min` : m === 0 ? `${h} h` : `${h} h ${m} min`;
	}

	function hiddenNote(count: number, window: string): string {
		return `${count === 1 ? '1 recipe is' : `${count} recipes are`} hidden: longer than ${window}.`;
	}

	onMount(() => {
		modeId = readMode();
		void load();
	});
</script>

<section class="suggest" aria-label="Suggestions" aria-busy={loading}>
	<div class="bar">
		<h4>Suggestions</h4>
		{#if data && data.modes.length > 0}
			<label>
				<span class="visually-hidden">Mode</span>
				<select value={modeId} onchange={(e) => changeMode(e.currentTarget.value)} disabled={loading}>
					{#each data.modes as m (m.id)}
						<option value={m.id}>{m.name}</option>
					{/each}
				</select>
			</label>
		{/if}
		<button type="button" class="icon-btn" aria-label="Close the suggestions" title="Close" onclick={onclose}>
			<Icon name="close" />
		</button>
	</div>

	{#if errorMessage}
		<p class="error" role="alert">{errorMessage}</p>
	{:else if data === null}
		<p class="muted">Loading…</p>
	{:else if data.window?.kind === 'away'}
		<p class="muted">Not at home for this meal: there are no suggestions.</p>
	{:else if data.modes.length === 0}
		<p class="muted">There are no suggester modes.</p>
	{:else}
		{#if data.results.length === 0}
			<p class="muted">No recipe matches this mode.</p>
		{:else}
			<ol class="results">
				{#each data.results as r (r.slug)}
					<li>
						<div class="text">
							<a href={`/recipes/${r.slug}`} lang={locale}>{r.title}</a>
							<span class="meta">
								{#if r.totalTime !== null}<span class="time"><Icon name="clock" /> {formatMinutes(r.totalTime)}</span>{/if}
								{r.tokens.join(' · ')}
							</span>
						</div>
						<button type="button" class="btn small" disabled={busy} onclick={() => onpick(r.slug)}>Add</button>
					</li>
				{/each}
			</ol>
		{/if}
		{#if data.hiddenByWindow > 0 && data.window}
			<p class="muted hidden-note">{hiddenNote(data.hiddenByWindow, formatTimeWindow(data.window))}</p>
		{/if}
		{#if data.results.length === limit && limit < SUGGEST_MAX_LIMIT}
			<button type="button" class="btn small" disabled={loading} onclick={more}>More</button>
		{/if}
	{/if}
</section>

<style>
	.suggest {
		display: grid;
		gap: 0.5rem;
		margin-top: 0.5rem;
		padding: 0.6rem 0.75rem;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface-2);
	}

	.bar {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}

	h4 {
		margin: 0;
		font-size: 0.9rem;
	}

	.bar label {
		flex: 1;
		min-width: 0;
	}

	select {
		width: 100%;
		max-width: 16rem;
		padding: 0.25rem 0.4rem;
		border: 1px solid var(--border-strong);
		border-radius: var(--radius-s);
		background: var(--surface);
		color: var(--text);
		font: inherit;
		font-size: 0.85rem;
	}

	.results {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.35rem;
	}

	.results li {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}

	.text {
		flex: 1;
		min-width: 0;
		display: grid;
	}

	.text a {
		font-weight: 600;
		overflow-wrap: anywhere;
	}

	.meta {
		color: var(--text-muted);
		font-size: 0.8rem;
	}

	.time {
		margin-right: 0.35rem;
		white-space: nowrap;
	}

	.muted {
		margin: 0;
		color: var(--text-muted);
		font-size: 0.875rem;
	}

	.error {
		margin: 0;
		color: var(--done);
		font-weight: 550;
		font-size: 0.875rem;
	}

	.icon-btn {
		border: 0;
		background: none;
		color: var(--text-muted);
		padding: 0.2rem;
		border-radius: var(--radius-s);
		cursor: pointer;
	}
</style>
