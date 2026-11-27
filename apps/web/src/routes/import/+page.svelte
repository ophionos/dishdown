<script lang="ts">
	import '#lib/styles/recipe-form.css';
	import { goto } from '$app/navigation';
	import Icon from '#lib/components/Icon.svelte';
	import { prepareImport, readPickedFiles, runImport, uploadBundledImage, type PreparedImport } from '#lib/client/file-import.ts';
	import { stashHandoff } from '#lib/client/import-handoff.ts';
	import type { ConflictPolicy, ImportUnitResult } from '@dishdown/core';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let prepared = $state<PreparedImport | null>(null);
	let reading = $state(false);
	let readError = $state('');
	let folder = $state('');
	let policy = $state<ConflictPolicy>('skip');
	let running = $state(false);
	let stopping = $state(false);
	let progress = $state({ done: 0, total: 0 });
	let results = $state<ImportUnitResult[]>([]);
	let finished = $state(false);
	let wasStopped = $state(false);
	let reviewing = $state(false);
	let reviewWarning = $state('');
	let cancelRequested = false;

	const found = $derived(prepared?.recipes.length ?? 0);
	const notRecognized = $derived(prepared?.problems.length ?? 0);
	const imported = $derived(results.filter((r) => r.status === 'imported').length);

	async function onPick(event: Event): Promise<void> {
		const input = event.currentTarget as HTMLInputElement;
		const files = Array.from(input.files ?? []);
		prepared = null;
		results = [];
		finished = false;
		readError = '';
		reviewWarning = '';
		if (files.length === 0) return;
		reading = true;
		try {
			prepared = prepareImport(await readPickedFiles(files));
		} catch (e) {
			readError = e instanceof Error ? e.message : String(e);
		} finally {
			reading = false;
		}
	}

	async function start(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (!prepared || prepared.recipes.length === 0 || running) return;
		running = true;
		stopping = false;
		cancelRequested = false;
		finished = false;
		wasStopped = false;
		results = [];
		progress = { done: 0, total: prepared.recipes.length };
		try {
			const out = await runImport(prepared.recipes, {
				folder,
				policy,
				isCancelled: () => cancelRequested,
				onProgress: (done, total) => (progress = { done, total })
			});
			results = out.results;
			wasStopped = out.cancelled;
		} finally {
			running = false;
			finished = true;
		}
	}

	function stop(): void {
		cancelRequested = true;
		stopping = true;
	}

	/** One recipe: upload its image (if any), then open /new with the recipe filled in. */
	async function review(): Promise<void> {
		const item = prepared?.recipes[0];
		if (!item || reviewing) return;
		reviewing = true;
		reviewWarning = '';
		try {
			let heroImage = item.recipe.heroImage;
			if (item.image) {
				try {
					heroImage = await uploadBundledImage(item.image, item.title);
				} catch (e) {
					reviewWarning = `The image was not imported: ${e instanceof Error ? e.message : String(e)}`;
				}
			}
			let stored = false;
			try {
				stored = stashHandoff(window.sessionStorage, { ...item.recipe, heroImage });
			} catch {
				// Storage is blocked.
			}
			if (!stored) {
				reviewWarning = 'This browser cannot pass the recipe to the form. Use "Import".';
				return;
			}
			await goto('/new');
		} finally {
			reviewing = false;
		}
	}

	const STATUS_LABEL: Record<ImportUnitResult['status'], string> = { imported: 'Imported', skipped: 'Skipped', failed: 'Failed' };
</script>

<svelte:head>
	<title>Import files · Dishdown: Redom Kitchen</title>
</svelte:head>

<div class="recipe-form">
	<a class="back" href="/new"><Icon name="back" /> New recipe</a>
	<h1>Import files</h1>

	<form onsubmit={start}>
		<label class="field">
			<span class="field-label">Files</span>
			<input type="file" multiple accept=".json,.zip,application/json,application/zip" disabled={running} onchange={onPick} />
			<p class="hint">
				JSON files with a schema.org Recipe, and Mealie recipe exports (a .zip with its image, or the .json). A file can hold
				several recipes. Dishdown reads the files in this browser.
			</p>
		</label>

		{#if reading}<p class="hint" role="status">Reading the files…</p>{/if}
		{#if readError}<p class="error" role="alert">{readError}</p>{/if}

		{#if prepared}
			{#each prepared.warnings as w (w)}<p class="notice" role="status">{w}</p>{/each}
			<section class="summary" aria-labelledby="summary-heading">
				<h2 id="summary-heading">{found} {found === 1 ? 'recipe' : 'recipes'} found, {notRecognized} not recognized</h2>
				{#if found > 0}
					<ul class="rows">
						{#each prepared.recipes as r (r.label)}
							<li>
								<span class="name">{r.title}</span>
								<span class="meta">{r.label}{r.hasImage ? ' · with image' : ''}</span>
							</li>
						{/each}
					</ul>
				{/if}
				{#if notRecognized > 0}
					<h3>Not recognized</h3>
					<ul class="rows problems">
						{#each prepared.problems as p, i (`${i}:${p.label}`)}
							<li>
								<span class="name">{p.label}</span>
								<span class="meta">{p.reason}</span>
							</li>
						{/each}
					</ul>
				{/if}
			</section>

			{#if found > 0}
				<label class="field">
					<span class="field-label">Folder</span>
					<input type="text" list="folders" placeholder="(top folder)" bind:value={folder} disabled={running} />
					<datalist id="folders">
						{#each data.folders.filter((f) => f !== '') as f (f)}<option value={f}></option>{/each}
					</datalist>
					<p class="hint">A folder below recipes/. A new name makes a new folder. Empty means the top folder.</p>
				</label>

				<fieldset>
					<legend>If the name is taken</legend>
					<label class="check"><input type="radio" name="policy" value="skip" bind:group={policy} disabled={running} /> Skip</label>
					<label class="check"><input type="radio" name="policy" value="keep-both" bind:group={policy} disabled={running} /> Keep both</label>
					<p class="hint">
						{policy === 'skip' ? 'The recipe is not imported. The existing note is not changed.' : 'The new recipe gets a number: "Name (2)". The existing note is not changed.'}
					</p>
				</fieldset>

				{#if reviewWarning}<p class="notice" role="status">{reviewWarning}</p>{/if}

				<div class="bar">
					<button type="submit" class="btn primary" disabled={running || reviewing}>
						{running ? 'Importing…' : `Import ${found === 1 ? '1 recipe' : `${found} recipes`}`}
					</button>
					{#if running}
						<button type="button" class="btn" disabled={stopping} onclick={stop}>{stopping ? 'Stopping…' : 'Stop'}</button>
						<progress max={progress.total} value={progress.done}></progress>
						<span class="status" role="status">{progress.done} of {progress.total}</span>
					{:else if found === 1}
						<button type="button" class="btn" disabled={reviewing} onclick={review}>{reviewing ? 'Preparing…' : 'Review in the form'}</button>
					{/if}
				</div>
			{/if}
		{/if}
	</form>

	{#if finished}
		<section class="results" aria-labelledby="results-heading">
			<h2 id="results-heading">
				{imported} of {progress.total} imported{wasStopped ? ' (stopped)' : ''}
			</h2>
			<ul class="rows">
				{#each results as r, i (`${i}:${r.label}`)}
					<li class={r.status}>
						<span class="name">
							<span class="badge {r.status}">{STATUS_LABEL[r.status]}</span>
							{#if r.status === 'imported' && r.slug}<a href="/recipes/{r.slug}">{r.title}</a>{:else}{r.title ?? r.label}{/if}
						</span>
						<span class="meta">{r.label}</span>
						{#if r.reason}<span class="reason">{r.reason}</span>{/if}
						{#each r.warnings as w (w)}<span class="reason warn">{w}</span>{/each}
					</li>
				{/each}
			</ul>
		</section>
	{/if}
</div>

<style>
	.summary,
	.results {
		margin: 0 0 1.5rem;
		padding: 1rem;
		border: 1px solid var(--border);
		border-radius: var(--radius);
	}

	h2 {
		margin: 0 0 0.6rem;
		font-size: 1.1rem;
	}

	h3 {
		margin: 1rem 0 0.4rem;
		font-size: 1rem;
	}

	.rows {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.rows li {
		display: flex;
		flex-direction: column;
		gap: 0.1rem;
		padding: 0.4rem 0;
		border-top: 1px solid var(--border);
		overflow-wrap: anywhere;
	}

	.rows li:first-child {
		border-top: 0;
	}

	.name {
		font-weight: 600;
	}

	.meta {
		color: var(--text-muted);
		font-size: 0.85rem;
	}

	.reason {
		font-size: 0.9rem;
	}

	.reason.warn {
		color: var(--warn);
	}

	.badge {
		display: inline-block;
		margin-right: 0.4rem;
		padding: 0 0.45rem;
		border-radius: 999px;
		font-size: 0.78rem;
		font-weight: 650;
		background: var(--surface-2);
		color: var(--text-muted);
	}

	.badge.imported {
		background: var(--accent-soft, var(--surface-2));
		color: var(--accent);
	}

	.badge.failed {
		background: var(--done-soft);
		color: var(--done);
	}

	.badge.skipped {
		background: var(--warn-soft);
		color: var(--warn);
	}

	progress {
		flex: 1;
		min-width: 6rem;
	}
</style>
