<script lang="ts">
	import { onMount } from 'svelte';
	import { formatTimeWindow } from '@dishdown/core';
	import { page } from '$app/state';
	import { SUGGEST_DEFAULT_LIMIT, SUGGEST_MAX_LIMIT, type SuggestData } from '#lib/suggest-types.ts';
	import { parseErrorBody } from '#lib/error-codes.ts';
	import { errorText } from '#lib/client/error-text.ts';
	import { modeName } from '#lib/client/mode-name.ts';
	import { factsLine } from '#lib/client/suggest-facts.ts';
	import { currentLanguage, t } from '#lib/i18n/use.svelte.ts';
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
				if (mine === seq) errorMessage = t().suggest.offline;
				return;
			}
			if (res.status === 404 && modeId !== null) {
				// The remembered mode is gone: fall back to the default.
				modeId = null;
				return load();
			}
			if (!res.ok) {
				const body = parseErrorBody(await res.json().catch(() => null));
				if (mine === seq) errorMessage = body ? errorText(currentLanguage(), body) : t().suggest.refused(res.status);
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

	onMount(() => {
		modeId = readMode();
		void load();
	});
</script>

<section class="suggest" aria-label={t().suggest.title} aria-busy={loading}>
	<div class="bar">
		<h4>{t().suggest.title}</h4>
		{#if data && data.modes.length > 0}
			<label>
				<span class="visually-hidden">{t().suggest.mode}</span>
				<select value={modeId} onchange={(e) => changeMode(e.currentTarget.value)} disabled={loading}>
					{#each data.modes as m (m.id)}
						<option value={m.id}>{modeName(m, t().modes.builtinNames)}</option>
					{/each}
				</select>
			</label>
		{/if}
		<button type="button" class="icon-btn ghost small" aria-label={t().suggest.closeLabel} title={t().suggest.close} onclick={onclose}>
			<Icon name="close" />
		</button>
	</div>

	{#if errorMessage}
		<p class="error" role="alert">{errorMessage}</p>
	{:else if data === null}
		<p class="muted">{t().suggest.loading}</p>
	{:else if data.window?.kind === 'away'}
		<p class="muted">{t().suggest.away}</p>
	{:else if data.modes.length === 0}
		<p class="muted">{t().suggest.noModes}</p>
	{:else}
		{#if data.results.length === 0}
			<p class="muted">{t().suggest.noMatch}</p>
		{:else}
			<ol class="results">
				{#each data.results as r (r.slug)}
					<li>
						<div class="text">
							<a href={`/recipes/${r.slug}`} lang={locale}>{r.title}</a>
							<span class="meta">
								{#if r.totalTime !== null}<span class="time"><Icon name="clock" /> {formatMinutes(r.totalTime)}</span>{/if}
								<span lang={currentLanguage()}>{factsLine(r.facts, t().suggest.facts, formatMinutes)}</span>
							</span>
						</div>
						<button type="button" class="btn small" disabled={busy} onclick={() => onpick(r.slug)}>{t().suggest.add}</button>
					</li>
				{/each}
			</ol>
		{/if}
		{#if data.hiddenByWindow > 0 && data.window}
			<p class="muted hidden-note">{t().suggest.hidden(data.hiddenByWindow, formatTimeWindow(data.window, page.data.clockFormat))}</p>
		{/if}
		{#if data.results.length === limit && limit < SUGGEST_MAX_LIMIT}
			<button type="button" class="btn small" disabled={loading} onclick={more}>{t().suggest.more}</button>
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
		min-height: var(--control-h-s);
		padding-top: 0.3rem;
		padding-bottom: 0.3rem;
		font-size: 0.9rem;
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

</style>
