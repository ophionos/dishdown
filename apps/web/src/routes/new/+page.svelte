<script lang="ts">
	import '#lib/styles/recipe-form.css';
	import { untrack } from 'svelte';
	import { beforeNavigate, goto } from '$app/navigation';
	import { takeHandoff } from '#lib/client/import-handoff.ts';
	import FilePicker from '#lib/components/FilePicker.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import TagInput from '#lib/components/TagInput.svelte';
	import { resizePhoto } from '#lib/client/photo-resize.ts';
	import { CodedError } from '#lib/error-codes.ts';
	import { ListRequestError, postOp } from '#lib/client/grocery-client.ts';
	import { createRequestFromForm, emptyNewRecipeForm, formFromImport, hasContent, NUTRIENTS, type NewRecipeForm } from '#lib/client/import-form.ts';
	import { errorText } from '#lib/client/error-text.ts';
	import { currentLanguage, t } from '#lib/i18n/use.svelte.ts';
	import { MAX_TITLE, minutesFromText, type EditResult } from '#lib/recipe-edit-types.ts';
	import { AI_PHOTO_RESIZE_LIMIT, type ImportRequest, type ImportResponse } from '#lib/import-types.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	/** An import or a create with an image download can take the server's 15 s fetch limit and more. */
	const SLOW_REQUEST_MS = 45_000;
	/** AI import (#43): the server waits up to 120 s for the model, this page a little longer. */
	const AI_REQUEST_MS = 150_000;
	const nutrientLabel = (key: (typeof NUTRIENTS)[number]): string =>
		({
			calories: t().recipeForm.caloriesKcal,
			protein: t().recipeForm.protein,
			fat: t().recipeForm.fat,
			carbs: t().recipeForm.carbs
		})[key];

	let form = $state<NewRecipeForm>(emptyNewRecipeForm());
	let busy = $state(false);
	let errorMessage = $state('');
	let leaving = false;
	let leaveTo = $state<URL | null>(null);

	let importUrl = $state('');
	let importText = $state('');
	let importTitle = $state('');
	let importing = $state(false);
	/** An AI import runs: the page says that it can take two minutes. */
	let readingWithAi = $state(false);
	let importPhoto = $state<File | null>(null);
	let importError = $state('');
	let importWarning = $state('');
	/** An import that waits for "Replace", because the form has content. */
	let pending = $state<ImportResponse | null>(null);

	const dirty = $derived(hasContent(form));

	const TIME_KEYS = ['prepTime', 'cookTime', 'totalTime'] as const;
	// The same check as the server's (minutesFromText), shown on the field before any post.
	const timeErrors = $derived({
		prepTime: minutesFromText(form.prepTime) === undefined ? t().recipeForm.timeErrors.prepTime : '',
		cookTime: minutesFromText(form.cookTime) === undefined ? t().recipeForm.timeErrors.cookTime : '',
		totalTime: minutesFromText(form.totalTime) === undefined ? t().recipeForm.timeErrors.totalTime : ''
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
				importWarning = t().newRecipe.fromFileNotice;
			}
		});
	});

	function offlineOr(e: unknown, offline: string): string {
		return e instanceof ListRequestError && e.status === 0 ? offline : errorText(currentLanguage(), e);
	}

	function applyImport(result: ImportResponse): void {
		form = formFromImport(form, result.recipe);
		importWarning = result.warning ? errorText(currentLanguage(), result.warning) : '';
		pending = null;
	}

	async function runImport(makeRequest: () => ImportRequest | Promise<ImportRequest>, ai = false): Promise<void> {
		importing = true;
		readingWithAi = ai;
		importError = '';
		importWarning = '';
		pending = null;
		try {
			const req = await makeRequest();
			const result = await postOp<ImportResponse>('/api/import', req, fetch, ai ? AI_REQUEST_MS : SLOW_REQUEST_MS);
			if (dirty) pending = result;
			else applyImport(result);
		} catch (e) {
			importError = offlineOr(e, t().newRecipe.offlineImport);
		} finally {
			importing = false;
			readingWithAi = false;
		}
	}

	/** The photo as a JPEG data URI that keeps the JSON body under the server's 512 KB limit. */
	async function photoDataUri(file: File): Promise<string> {
		let blob: Blob;
		try {
			blob = await resizePhoto(file, AI_PHOTO_RESIZE_LIMIT);
		} catch (e) {
			// A coded error has its own text; any other means the browser cannot read the file.
			if (e instanceof CodedError) throw e;
			throw new Error(t().history.unreadableImage);
		}
		return new Promise((resolve, reject) => {
			const reader = new FileReader();
			reader.onload = () => resolve(String(reader.result));
			reader.onerror = () => reject(new Error(t().history.unreadableImage));
			reader.readAsDataURL(blob);
		});
	}

	function importPhotoWithAi(): void {
		const file = importPhoto;
		if (file) void runImport(async () => ({ kind: 'photo', image: await photoDataUri(file) }), true);
	}

	function importTextWithAi(): void {
		if (importText.trim()) void runImport(() => ({ kind: 'text', text: importText, title: importTitle, ai: true }), true);
	}

	function importFromUrl(event: SubmitEvent): void {
		event.preventDefault();
		const url = importUrl.trim();
		if (url) void runImport(() => ({ kind: 'url', url }));
	}

	function importFromText(): void {
		if (importText.trim()) void runImport(() => ({ kind: 'text', text: importText, title: importTitle }));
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
		const req = createRequestFromForm(form, t().recipeForm);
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
			errorMessage = offlineOr(e, t().newRecipe.offlineCreate);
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
	<title>{t().newRecipe.pageTitle}</title>
</svelte:head>

<div class="recipe-form">
	<a class="back" href="/"><Icon name="back" /> {t().newRecipe.allRecipes}</a>
	<h1>{t().newRecipe.heading}</h1>

	{#if leaveTo}
		<p class="notice" role="alert">
			{t().recipeForm.unsavedChanges}
			<button
				type="button"
				class="btn small"
				onclick={() => {
					leaving = true;
					void goto(leaveTo!);
				}}>{t().recipeForm.leaveWithoutSaving}</button
			>
			<button type="button" class="btn small" onclick={() => (leaveTo = null)}>{t().recipeForm.stay}</button>
		</p>
	{/if}

	<section class="import" aria-labelledby="import-heading">
		<h2 id="import-heading">{t().newRecipe.importHeading}</h2>
		<form class="import-row" onsubmit={importFromUrl}>
			<label class="visually-hidden" for="import-url">{t().newRecipe.importUrlLabel}</label>
			<input id="import-url" type="url" inputmode="url" placeholder="https://…" bind:value={importUrl} />
			<button type="submit" class="btn" disabled={importing || importUrl.trim() === ''}>{importing ? t().newRecipe.reading : t().newRecipe.import}</button>
		</form>
		<p class="hint">{t().newRecipe.importHint}</p>
		<p class="hint"><a href="/import">{t().newRecipe.importFiles}</a></p>
		<details>
			<summary>{t().newRecipe.pasteInstead}</summary>
			<label class="field">
				<span class="field-label">{t().newRecipe.recipeText}</span>
				<textarea rows="8" bind:value={importText}></textarea>
				<p class="hint">{t().newRecipe.recipeTextHint}</p>
			</label>
			<label class="field">
				<span class="field-label">{t().newRecipe.titleOptional}</span>
				<input type="text" maxlength={MAX_TITLE} bind:value={importTitle} />
			</label>
			<div class="import-actions">
				<button type="button" class="btn" disabled={importing || importText.trim() === ''} onclick={importFromText}>{t().newRecipe.readText}</button>
				{#if data.aiImport}
					<button type="button" class="btn" disabled={importing || importText.trim() === ''} onclick={importTextWithAi}>{t().newRecipe.readWithAi}</button>
				{/if}
			</div>
			{#if data.aiImport}<p class="hint">{t().newRecipe.aiTextHint}</p>{/if}
		</details>
		{#if data.aiImport}
			<details>
				<summary>{t().newRecipe.photoInstead}</summary>
				<div class="field">
					<FilePicker accept="image/*" label={t().newRecipe.photoLabel} disabled={importing} onfiles={(files) => (importPhoto = files[0] ?? null)} />
					<p class="hint">{t().newRecipe.photoHint}</p>
				</div>
				<button type="button" class="btn" disabled={importing || !importPhoto} onclick={importPhotoWithAi}>{t().newRecipe.readWithAi}</button>
			</details>
		{/if}
		{#if readingWithAi}<p class="notice" role="status">{t().newRecipe.readingWithAi}</p>{/if}
		{#if importError}<p class="error" role="alert">{importError}</p>{/if}
		{#if pending}
			<p class="notice" role="alert">
				{t().newRecipe.replaceNotice}
				<button type="button" class="btn small" onclick={() => applyImport(pending!)}>{t().newRecipe.replace}</button>
				<button type="button" class="btn small" onclick={() => (pending = null)}>{t().newRecipe.keepMine}</button>
			</p>
		{/if}
		{#if importWarning}<p class="notice" role="status">{importWarning}</p>{/if}
	</section>

	<form onsubmit={create}>
		<label class="field">
			<span class="field-label">{t().newRecipe.title}</span>
			<input type="text" required maxlength={MAX_TITLE} bind:value={form.title} />
			<p class="hint">{t().newRecipe.titleHint}</p>
		</label>

		<label class="field">
			<span class="field-label">{t().newRecipe.folder}</span>
			<input type="text" list="folders" placeholder={t().newRecipe.topFolder} bind:value={form.folder} />
			<datalist id="folders">
				{#each data.folders.filter((f) => f !== '') as f (f)}<option value={f}></option>{/each}
			</datalist>
			<p class="hint">{t().newRecipe.folderHint}</p>
		</label>

		<fieldset>
			<label class="check"><input type="checkbox" bind:checked={form.recipeMd} /> {t().newRecipe.recipeMd}</label>
			<p class="hint">{form.recipeMd ? t().newRecipe.recipeMdOn : t().newRecipe.recipeMdOff}</p>
		</fieldset>

		<label class="field">
			<span class="field-label">{t().newRecipe.description}</span>
			<textarea rows="3" bind:value={form.description}></textarea>
		</label>

		<div class="field">
			<label class="field-label" for="new-tags">{t().recipeForm.tags}</label>
			<TagInput id="new-tags" bind:tags={form.tags} known={data.knownTags} />
		</div>

		<fieldset>
			<legend>{t().recipeForm.timesAndServings}</legend>
			<div class="grid">
				{#each TIME_KEYS as key (key)}
					<label>
						<span>{t().recipeForm[key]}</span>
						<input type="text" bind:value={form[key]} aria-invalid={timeErrors[key] ? 'true' : undefined} />
						{#if timeErrors[key]}<p class="error" role="alert">{timeErrors[key]}</p>{/if}
					</label>
				{/each}
				<label><span>{t().recipeForm.servings}</span><input type="text" bind:value={form.servings} /></label>
			</div>
			<p class="hint">{t().newRecipe.timeHint}</p>
		</fieldset>

		<label class="field">
			<span class="field-label">{t().recipeForm.ingredients}</span>
			<textarea class="list" rows="10" bind:value={form.ingredients} placeholder={t().newRecipe.ingredientsPlaceholder}></textarea>
			<p class="hint">{t().newRecipe.ingredientsHint}</p>
		</label>

		<label class="field">
			<span class="field-label">{t().recipeForm.steps}</span>
			<textarea class="list" rows="10" bind:value={form.steps}></textarea>
			<p class="hint">{t().newRecipe.stepsHint}</p>
		</label>

		<label class="field">
			<span class="field-label">{t().recipeForm.notes}</span>
			<textarea rows="4" bind:value={form.notes}></textarea>
			<p class="hint">{t().editor.notesHint}</p>
		</label>

		<label class="field">
			<span class="field-label">{t().recipeForm.image}</span>
			<input type="url" inputmode="url" placeholder="https://…" bind:value={form.image} />
			<p class="hint">{t().newRecipe.imageHint}</p>
		</label>

		<label class="field">
			<span class="field-label">{t().newRecipe.source}</span>
			<input type="url" inputmode="url" placeholder="https://…" bind:value={form.sourceUrl} />
		</label>

		<fieldset>
			<legend>{t().newRecipe.nutrition}</legend>
			<div class="grid">
				{#each NUTRIENTS as key (key)}
					<label><span>{nutrientLabel(key)}</span><input type="text" inputmode="decimal" bind:value={form[key]} /></label>
				{/each}
			</div>
		</fieldset>

		{#if errorMessage}<p class="error" role="alert">{errorMessage}</p>{/if}

		<div class="bar">
			<button type="submit" class="btn primary" disabled={busy || form.title.trim() === ''}>{busy ? t().newRecipe.creating : t().newRecipe.create}</button>
			<a class="btn" href="/">{t().common.cancel}</a>
			{#if form.title.trim() === ''}<span class="muted">{t().newRecipe.needTitle}</span>{/if}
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

	.import-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}

	.import .error,
	.import .notice {
		margin: 0.75rem 0 0;
	}
</style>
