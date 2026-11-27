<script lang="ts">
	import '#lib/styles/recipe-form.css';
	import { untrack } from 'svelte';
	import { beforeNavigate, goto } from '$app/navigation';
	import { takeHandoff } from '#lib/client/import-handoff.ts';
	import Icon from '#lib/components/Icon.svelte';
	import { ListRequestError, postOp } from '#lib/client/grocery-client.ts';
	import { createRequestFromForm, emptyNewRecipeForm, formFromImport, hasContent, NUTRIENTS, type NewRecipeForm } from '#lib/client/import-form.ts';
	import { MAX_TITLE, minutesFromText, TIME_ERRORS, type EditResult } from '#lib/recipe-edit-types.ts';
	import type { ImportRequest, ImportResponse } from '#lib/import-types.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	/** An import or a create with an image download can take the server's 15 s fetch limit and more. */
	const SLOW_REQUEST_MS = 45_000;
	const NUTRIENT_LABELS: Record<(typeof NUTRIENTS)[number], string> = {
		calories: 'Calories (kcal)',
		protein: 'Protein (g)',
		fat: 'Fat (g)',
		carbs: 'Carbs (g)'
	};

	let form = $state<NewRecipeForm>(emptyNewRecipeForm());
	let busy = $state(false);
	let errorMessage = $state('');
	let leaving = false;
	let leaveTo = $state<URL | null>(null);

	let importUrl = $state('');
	let importText = $state('');
	let importTitle = $state('');
	let importing = $state(false);
	let importError = $state('');
	let importWarning = $state('');
	/** An import that waits for "Replace", because the form has content. */
	let pending = $state<ImportResponse | null>(null);

	const dirty = $derived(hasContent(form));

	const TIME_FIELDS = [
		['prepTime', 'Prep time'],
		['cookTime', 'Cook time'],
		['totalTime', 'Total time']
	] as const;
	// The same check as the server's (minutesFromText), shown on the field before any post.
	const timeErrors = $derived({
		prepTime: minutesFromText(form.prepTime) === undefined ? TIME_ERRORS.prepTime : '',
		cookTime: minutesFromText(form.cookTime) === undefined ? TIME_ERRORS.cookTime : '',
		totalTime: minutesFromText(form.totalTime) === undefined ? TIME_ERRORS.totalTime : ''
	});

	// "Review in the form" from /import: the recipe waits in sessionStorage. It loads
	// after mount, never during render, and the key is removed so a reload starts empty.
	$effect(() => {
		untrack(() => {
			let handed = null;
			try {
				handed = takeHandoff(window.sessionStorage);
			} catch {
				// Storage is blocked: the form stays empty.
			}
			if (handed) {
				form = formFromImport(form, handed);
				importWarning = 'The recipe comes from a file. Check every field before you save.';
			}
		});
	});

	function offlineOr(e: unknown, offline: string): string {
		return e instanceof ListRequestError && e.status === 0 ? offline : e instanceof Error ? e.message : String(e);
	}

	function applyImport(result: ImportResponse): void {
		form = formFromImport(form, result.recipe);
		importWarning = result.warning ?? '';
		pending = null;
	}

	async function runImport(req: ImportRequest): Promise<void> {
		importing = true;
		importError = '';
		importWarning = '';
		pending = null;
		try {
			const result = await postOp<ImportResponse>('/api/import', req, fetch, SLOW_REQUEST_MS);
			if (dirty) pending = result;
			else applyImport(result);
		} catch (e) {
			importError = offlineOr(e, 'You are offline. Import needs a connection.');
		} finally {
			importing = false;
		}
	}

	function importFromUrl(event: SubmitEvent): void {
		event.preventDefault();
		if (importUrl.trim()) void runImport({ kind: 'url', url: importUrl.trim() });
	}

	function importFromText(): void {
		if (importText.trim()) void runImport({ kind: 'text', text: importText, title: importTitle });
	}

	async function create(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (!form.title.trim()) return;
		// A time error is already shown on its field: go there, do not repeat it.
		const invalid = (event.currentTarget as HTMLFormElement).querySelector<HTMLElement>('[aria-invalid="true"]');
		if (invalid) {
			errorMessage = '';
			invalid.focus();
			return;
		}
		const req = createRequestFromForm(form);
		if (typeof req === 'string') {
			errorMessage = req;
			return;
		}
		busy = true;
		errorMessage = '';
		try {
			const result = await postOp<EditResult>('/api/recipes', req, fetch, req.image ? SLOW_REQUEST_MS : undefined);
			leaving = true;
			await goto(`/recipes/${result.slug}`, { replace: true });
		} catch (e) {
			errorMessage = offlineOr(e, 'You are offline. The recipe was not created.');
		} finally {
			busy = false;
		}
	}

	beforeNavigate((navigation) => {
		if (leaving || !dirty || !navigation.to) return;
		navigation.cancel();
		if (navigation.type !== 'leave') leaveTo = navigation.to.url;
	});
</script>

<svelte:head>
	<title>New recipe · Dishdown: Redom Kitchen</title>
</svelte:head>

<div class="recipe-form">
	<a class="back" href="/"><Icon name="back" /> All recipes</a>
	<h1>New recipe</h1>

	{#if leaveTo}
		<p class="notice" role="alert">
			You have changes that are not saved.
			<button
				type="button"
				class="btn small"
				onclick={() => {
					leaving = true;
					void goto(leaveTo!);
				}}>Leave without saving</button
			>
			<button type="button" class="btn small" onclick={() => (leaveTo = null)}>Stay</button>
		</p>
	{/if}

	<section class="import" aria-labelledby="import-heading">
		<h2 id="import-heading">Import</h2>
		<form class="import-row" onsubmit={importFromUrl}>
			<label class="visually-hidden" for="import-url">Web address of a recipe</label>
			<input id="import-url" type="url" inputmode="url" placeholder="https://…" bind:value={importUrl} />
			<button type="submit" class="btn" disabled={importing || importUrl.trim() === ''}>{importing ? 'Reading…' : 'Import'}</button>
		</form>
		<p class="hint">A page with recipe data (most recipe sites), or a YouTube or TikTok video with the recipe in its description.</p>
		<p class="hint"><a href="/import">Import files (JSON, Mealie)</a></p>
		<details>
			<summary>Paste the recipe text instead</summary>
			<label class="field">
				<span class="field-label">Recipe text</span>
				<textarea rows="8" bind:value={importText}></textarea>
				<p class="hint">Headings such as "Ingredientes" and "Preparação" divide the text into ingredients and steps.</p>
			</label>
			<label class="field">
				<span class="field-label">Title (optional)</span>
				<input type="text" maxlength={MAX_TITLE} bind:value={importTitle} />
			</label>
			<button type="button" class="btn" disabled={importing || importText.trim() === ''} onclick={importFromText}>Read text</button>
		</details>
		{#if importError}<p class="error" role="alert">{importError}</p>{/if}
		{#if pending}
			<p class="notice" role="alert">
				The import replaces what you typed in the form.
				<button type="button" class="btn small" onclick={() => applyImport(pending!)}>Replace</button>
				<button type="button" class="btn small" onclick={() => (pending = null)}>Keep my text</button>
			</p>
		{/if}
		{#if importWarning}<p class="notice" role="status">{importWarning}</p>{/if}
	</section>

	<form onsubmit={create}>
		<label class="field">
			<span class="field-label">Title</span>
			<input type="text" required maxlength={MAX_TITLE} bind:value={form.title} />
			<p class="hint">The title is also the file name.</p>
		</label>

		<label class="field">
			<span class="field-label">Folder</span>
			<input type="text" list="folders" placeholder="(top folder)" bind:value={form.folder} />
			<datalist id="folders">
				{#each data.folders.filter((f) => f !== '') as f (f)}<option value={f}></option>{/each}
			</datalist>
			<p class="hint">A folder below recipes/. Use "/" for a folder inside a folder. A new name makes a new folder.</p>
		</label>

		<fieldset>
			<label class="check"><input type="checkbox" bind:checked={form.recipeMd} /> RecipeMD format</label>
			<p class="hint">
				{form.recipeMd
					? 'The note uses RecipeMD: the ingredients and the method are separated by "---" lines.'
					: 'The note uses "## Ingredients" and "## Instructions" headings.'}
			</p>
		</fieldset>

		<label class="field">
			<span class="field-label">Description</span>
			<textarea rows="3" bind:value={form.description}></textarea>
		</label>

		<fieldset>
			<legend>Times and servings</legend>
			<div class="grid">
				{#each TIME_FIELDS as [key, label] (key)}
					<label>
						<span>{label}</span>
						<input type="text" bind:value={form[key]} aria-invalid={timeErrors[key] ? 'true' : undefined} />
						{#if timeErrors[key]}<p class="error" role="alert">{timeErrors[key]}</p>{/if}
					</label>
				{/each}
				<label><span>Servings</span><input type="text" bind:value={form.servings} /></label>
			</div>
			<p class="hint">A number is minutes. "45 min", "1h30" and "1 hora e 30 minutos" also work.</p>
		</fieldset>

		<label class="field">
			<span class="field-label">Ingredients</span>
			<textarea class="list" rows="10" bind:value={form.ingredients} placeholder={'*200 g* flour\n*2* eggs\n## Topping\n*1* lemon'}></textarea>
			<p class="hint">One item per line. A line that starts with "## " starts a group. Put an amount in *stars* to make it scale.</p>
		</label>

		<label class="field">
			<span class="field-label">Steps</span>
			<textarea class="list" rows="10" bind:value={form.steps}></textarea>
			<p class="hint">One step per line.</p>
		</label>

		<label class="field">
			<span class="field-label">Notes</span>
			<textarea rows="4" bind:value={form.notes}></textarea>
			<p class="hint">Markdown.</p>
		</label>

		<label class="field">
			<span class="field-label">Image</span>
			<input type="url" inputmode="url" placeholder="https://…" bind:value={form.image} />
			<p class="hint">The address of an image. Dishdown saves a copy in images/ when it creates the recipe.</p>
		</label>

		<label class="field">
			<span class="field-label">Source</span>
			<input type="url" inputmode="url" placeholder="https://…" bind:value={form.sourceUrl} />
		</label>

		<fieldset>
			<legend>Nutrition</legend>
			<div class="grid">
				{#each NUTRIENTS as key (key)}
					<label><span>{NUTRIENT_LABELS[key]}</span><input type="text" inputmode="decimal" bind:value={form[key]} /></label>
				{/each}
			</div>
		</fieldset>

		{#if errorMessage}<p class="error" role="alert">{errorMessage}</p>{/if}

		<div class="bar">
			<button type="submit" class="btn primary" disabled={busy || form.title.trim() === ''}>{busy ? 'Creating…' : 'Create recipe'}</button>
			<a class="btn" href="/">Cancel</a>
			{#if form.title.trim() === ''}<span class="muted">Give the recipe a title first.</span>{/if}
		</div>
	</form>
</div>

<style>
	.muted {
		color: var(--text-muted);
		font-size: 0.9rem;
		align-self: center;
	}

	.import {
		margin: 0 0 1.75rem;
		padding: 1rem;
		border: 1px solid var(--border);
		border-radius: var(--radius);
	}

	.import h2 {
		margin: 0 0 0.6rem;
		font-size: 1.1rem;
	}

	.import-row {
		display: flex;
		gap: 0.5rem;
	}

	.import-row input {
		flex: 1;
		min-width: 0;
	}

	.import details {
		margin: 0.9rem 0 0;
	}

	.import .error,
	.import .notice {
		margin: 0.75rem 0 0;
	}
</style>
