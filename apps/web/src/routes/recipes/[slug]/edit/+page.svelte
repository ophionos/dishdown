<script lang="ts">
	import '#lib/styles/recipe-form.css';
	import { untrack } from 'svelte';
	import { beforeNavigate, goto, invalidate } from '$app/navigation';
	import Icon from '#lib/components/Icon.svelte';
	import MarkdownEditor from '#lib/components/MarkdownEditor.svelte';
	import { ListRequestError, postOp } from '#lib/client/grocery-client.ts';
	import { buildSaveOp, initialForm, isNumberText, type EditFormState } from '#lib/client/edit-form.ts';
	import { errorText } from '#lib/client/error-text.ts';
	import { currentLanguage, t } from '#lib/i18n/use.svelte.ts';
	import { MAX_TITLE, minutesFromText, type EditOp, type EditResult } from '#lib/recipe-edit-types.ts';
	import type { LoadedSection } from '@dishdown/core';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	type Tab = 'form' | 'markdown';
	let tab = $state<Tab>('form');
	// $state, not a writable $derived: the inputs bind to its properties, and only
	// a $state proxy makes those writes reactive. reload() and switchTab() reset it.
	let form = $state<EditFormState>(untrack(() => initialForm(data.edit)));
	let markdown = $derived(data.markdown);
	let rename = $state(false);
	let newTitle = $derived(data.title);
	let busy = $state(false);
	let errorMessage = $state('');
	let conflict = $state(false);
	let pendingTab = $state<Tab | null>(null);
	let leaveTo = $state<URL | null>(null);
	let leaving = false;

	const TIME_KEYS = ['prepTime', 'cookTime', 'totalTime'] as const;
	const formOp = $derived(buildSaveOp(data.edit, form));
	const markdownDirty = $derived(markdown !== data.markdown);
	const renameTo = $derived(rename && newTitle.trim() !== '' && newTitle.trim() !== data.title ? newTitle.trim() : null);
	const dirty = $derived((tab === 'form' ? formOp !== null : markdownDirty) || renameTo !== null);
	const nutritionOk = $derived(Object.values(form.nutrition).every(isNumberText));
	// A changed time field must read as a duration (the server writes minutes).
	// A value the note already holds is left alone, whatever it is.
	const startFields = $derived(initialForm(data.edit).fields);
	const timeErrors = $derived(
		Object.fromEntries(
			TIME_KEYS.map((k) => [
				k,
				form.fields[k].trim() !== startFields[k].trim() && minutesFromText(form.fields[k]) === undefined ? t().recipeForm.timeErrors[k] : ''
			])
		) as Record<(typeof TIME_KEYS)[number], string>
	);
	const timesOk = $derived(TIME_KEYS.every((k) => timeErrors[k] === ''));

	const NUTRITION_KEYS = ['caloriesProperty', 'proteinProperty', 'fatProperty', 'carbsProperty'] as const;
	const nutritionLabel = (key: (typeof NUTRITION_KEYS)[number]): string =>
		({
			caloriesProperty: t().recipeForm.calories,
			proteinProperty: t().recipeForm.protein,
			fatProperty: t().recipeForm.fat,
			carbsProperty: t().recipeForm.carbs
		})[key];

	function sectionHint(section: LoadedSection, name: 'ingredients' | 'steps'): string {
		if (section.status === 'ineligible') return t().editor.sectionIneligible;
		if (section.status === 'missing') return name === 'ingredients' ? t().editor.noIngredientsSection : t().editor.noStepsSection;
		return t().editor.listHint;
	}

	function switchTab(next: Tab): void {
		if (next === tab) return;
		const tabDirty = tab === 'form' ? formOp !== null : markdownDirty;
		if (tabDirty && pendingTab !== next) {
			pendingTab = next;
			return;
		}
		pendingTab = null;
		// Each tab starts again from the file as loaded.
		form = initialForm(data.edit);
		markdown = data.markdown;
		tab = next;
	}

	async function save(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		let op: EditOp | null;
		if (tab === 'form') {
			const base = formOp ?? (renameTo ? { op: 'save' as const, sections: [], fields: {}, renameTo: null } : null);
			op = base && { ...base, renameTo };
		} else {
			op = markdownDirty || renameTo ? { op: 'markdown', base: data.base, text: markdown, renameTo } : null;
		}
		if (!op) return;
		busy = true;
		errorMessage = '';
		conflict = false;
		try {
			const result = await postOp<EditResult>(`/api/recipes/${encodeURIComponent(data.slug)}`, op);
			leaving = true;
			await goto(`/recipes/${result.slug}`, { replace: true });
		} catch (e) {
			// Only `conflict` means "reload"; another 409 (a taken name) does not.
			conflict = e instanceof ListRequestError && e.status === 409 && e.code === 'conflict';
			errorMessage = e instanceof ListRequestError && e.status === 0 ? t().editor.offlineNotSaved : errorText(currentLanguage(), e);
		} finally {
			busy = false;
		}
	}

	async function reload(): Promise<void> {
		errorMessage = '';
		conflict = false;
		rename = false;
		await invalidate('dishdown:recipe');
		form = initialForm(data.edit);
		markdown = data.markdown;
	}

	// The notice can be above the fold: Stay takes focus (and scrolls into view),
	// and Stay or Escape moves focus to Save, so the keyboard user is not lost.
	function focusOnMount(node: HTMLElement): void {
		node.focus();
	}

	function stay(): void {
		leaveTo = null;
		document.querySelector<HTMLButtonElement>('.recipe-form button[type="submit"]')?.focus();
	}

	beforeNavigate((navigation) => {
		if (leaving || !dirty || !navigation.to) return;
		if (navigation.type === 'leave') {
			navigation.cancel(); // the browser asks before it closes the tab
			return;
		}
		navigation.cancel();
		leaveTo = navigation.to.url;
	});

	async function leaveAnyway(): Promise<void> {
		const to = leaveTo;
		if (!to) return;
		leaving = true;
		await goto(to);
	}
</script>

<svelte:head>
	<title>{t().editor.pageTitle(data.title)}</title>
</svelte:head>

<form class="recipe-form" onsubmit={save}>
	<a class="back" href={`/recipes/${data.slug}`}><Icon name="back" /> {data.title}</a>
	<h1>{t().editor.heading}</h1>

	{#if leaveTo}
		<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
		<p class="notice" role="alert" onkeydown={(e) => e.key === 'Escape' && stay()}>
			{t().recipeForm.unsavedChanges}
			<button type="button" class="btn small" onclick={leaveAnyway}>{t().recipeForm.leaveWithoutSaving}</button>
			<button type="button" class="btn small" onclick={stay} use:focusOnMount>{t().recipeForm.stay}</button>
		</p>
	{/if}

	<fieldset>
		<label class="check"><input type="checkbox" bind:checked={rename} /> {t().editor.renameFile}</label>
		{#if rename}
			<label class="field" style="margin-top: 0.5rem">
				<span class="visually-hidden">{t().editor.newTitle}</span>
				<input type="text" maxlength={MAX_TITLE} bind:value={newTitle} />
			</label>
		{/if}
		<p class="hint">
			{t().editor.fileIs} <code>{data.path}</code>. {t().editor.renameHint}
		</p>
	</fieldset>

	<div class="tabs" role="tablist" aria-label={t().editor.tabsLabel}>
		<button type="button" role="tab" id="tab-form" aria-controls="panel-form" aria-selected={tab === 'form'} onclick={() => switchTab('form')}>
			{t().editor.tabForm}
		</button>
		<button type="button" role="tab" id="tab-md" aria-controls="panel-md" aria-selected={tab === 'markdown'} onclick={() => switchTab('markdown')}>
			{t().editor.tabMarkdown}
		</button>
	</div>
	{#if pendingTab}
		<p class="notice" role="alert">
			{t().editor.discardNotice}
			<button type="button" class="btn small" onclick={() => switchTab(pendingTab!)}>{t().editor.switchAndDiscard}</button>
			<button type="button" class="btn small" onclick={() => (pendingTab = null)}>{t().recipeForm.stay}</button>
		</p>
	{/if}

	{#if tab === 'form'}
		<div id="panel-form" role="tabpanel" aria-labelledby="tab-form">
			<fieldset>
				<legend>{t().recipeForm.timesAndServings}</legend>
				<div class="grid">
					{#each TIME_KEYS as k (k)}
						<label>
							<span>{t().recipeForm[k]}</span>
							<input type="text" placeholder={t().editor.timePlaceholder} bind:value={form.fields[k]} aria-invalid={timeErrors[k] ? 'true' : undefined} />
							{#if timeErrors[k]}<span class="hint" role="alert">{timeErrors[k]}</span>{/if}
						</label>
					{/each}
					<label><span>{t().recipeForm.servings}</span><input type="text" bind:value={form.fields.servings} /></label>
				</div>
			</fieldset>

			<label class="field">
				<span class="field-label">{t().recipeForm.ingredients}</span>
				<textarea class="list" rows="10" bind:value={form.ingredients} readonly={data.edit.ingredients.status === 'ineligible'}></textarea>
				<p class="hint">{sectionHint(data.edit.ingredients, 'ingredients')}</p>
			</label>

			<label class="field">
				<span class="field-label">{t().recipeForm.steps}</span>
				<textarea class="list" rows="10" bind:value={form.steps} readonly={data.edit.steps.status === 'ineligible'}></textarea>
				<p class="hint">{sectionHint(data.edit.steps, 'steps')}</p>
			</label>

			<label class="field">
				<span class="field-label">{t().recipeForm.notes}</span>
				<textarea rows="5" bind:value={form.notes}></textarea>
				<p class="hint">{t().editor.notesHint} {data.edit.notes.present ? '' : t().editor.notesAdds}</p>
			</label>

			<details>
				<summary>{t().editor.imageAndNutrition}</summary>
				<label class="field">
					<span class="field-label">{t().recipeForm.image}</span>
					<input type="text" bind:value={form.fields.image} disabled={!data.edit.image.editable} />
					<p class="hint">
						{data.edit.image.editable ? t().editor.imageHint : t().editor.imageFromNote}
					</p>
				</label>
				<div class="grid">
					{#each NUTRITION_KEYS as k (k)}
						<label>
							<span>{nutritionLabel(k)}</span>
							<input type="text" inputmode="decimal" bind:value={form.nutrition[k]} aria-invalid={!isNumberText(form.nutrition[k])} />
						</label>
					{/each}
				</div>
				{#if !nutritionOk}<p class="hint" role="alert">{t().editor.nutritionNumber}</p>{/if}
			</details>
		</div>
	{:else}
		<div id="panel-md" role="tabpanel" aria-labelledby="tab-md">
			<MarkdownEditor bind:value={markdown} label={t().editor.markdownLabel} />
			<p class="hint">{t().editor.markdownHint}</p>
		</div>
	{/if}

	{#if errorMessage}
		<p class="error" role="alert">
			{errorMessage}
			{#if conflict}<button type="button" class="btn small" onclick={reload}>{t().editor.reload}</button>{/if}
		</p>
	{/if}

	<div class="bar">
		<button type="submit" class="btn primary" disabled={busy || !dirty || !nutritionOk || (tab === 'form' && !timesOk)}>{busy ? t().common.saving : t().common.save}</button>
		<a class="btn" href={`/recipes/${data.slug}`}>{t().common.cancel}</a>
		{#if !dirty}<span class="status">{t().editor.noChanges}</span>{/if}
	</div>
</form>

<style>
	.tabs {
		display: flex;
		gap: 0.25rem;
		margin: 0 0 1rem;
		border-bottom: 1px solid var(--border);
	}

	.tabs button {
		padding: 0.5rem 0.9rem;
		border: 0;
		border-bottom: 3px solid transparent;
		background: none;
		color: var(--text-muted);
		font: inherit;
		font-weight: 650;
		cursor: pointer;
	}

	.tabs button[aria-selected='true'] {
		border-bottom-color: var(--accent);
		color: var(--accent);
	}

	code {
		font-family: var(--font-mono);
		font-size: 0.85em;
		word-break: break-all;
	}
</style>
