<script lang="ts">
	import '#lib/styles/recipe-form.css';
	import { beforeNavigate, goto } from '$app/navigation';
	import { textareaToGroups } from '@dishdown/core';
	import Icon from '#lib/components/Icon.svelte';
	import { ListRequestError, postOp } from '#lib/client/grocery-client.ts';
	import { MAX_TITLE, type CreateRequest, type EditResult } from '#lib/recipe-edit-types.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let title = $state('');
	let folder = $state('');
	let recipeMd = $state(true);
	let description = $state('');
	let servings = $state('');
	let prepTime = $state('');
	let cookTime = $state('');
	let totalTime = $state('');
	let ingredients = $state('');
	let steps = $state('');
	let notes = $state('');
	let busy = $state(false);
	let errorMessage = $state('');
	let leaving = false;
	let leaveTo = $state<URL | null>(null);

	const dirty = $derived([title, description, servings, prepTime, cookTime, totalTime, ingredients, steps, notes].some((v) => v.trim() !== ''));

	async function create(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (!title.trim()) return;
		const req: CreateRequest = {
			title,
			folder,
			recipeMd,
			description,
			servings,
			prepTime,
			cookTime,
			totalTime,
			ingredients: textareaToGroups(ingredients),
			steps: textareaToGroups(steps),
			notes
		};
		busy = true;
		errorMessage = '';
		try {
			const result = await postOp<EditResult>('/api/recipes', req);
			leaving = true;
			await goto(`/recipes/${result.slug}`, { replace: true });
		} catch (e) {
			errorMessage =
				e instanceof ListRequestError && e.status === 0
					? 'You are offline. The recipe was not created.'
					: e instanceof Error
						? e.message
						: String(e);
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
	<title>New recipe · Dishdown</title>
</svelte:head>

<form class="recipe-form" onsubmit={create}>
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

	<label class="field">
		<span class="field-label">Title</span>
		<input type="text" required maxlength={MAX_TITLE} bind:value={title} />
		<p class="hint">The title is also the file name.</p>
	</label>

	<label class="field">
		<span class="field-label">Folder</span>
		<input type="text" list="folders" placeholder="(top folder)" bind:value={folder} />
		<datalist id="folders">
			{#each data.folders.filter((f) => f !== '') as f (f)}<option value={f}></option>{/each}
		</datalist>
		<p class="hint">A folder below recipes/. Use "/" for a folder inside a folder. A new name makes a new folder.</p>
	</label>

	<fieldset>
		<label class="check"><input type="checkbox" bind:checked={recipeMd} /> RecipeMD format</label>
		<p class="hint">
			{recipeMd
				? 'The note uses RecipeMD: the ingredients and the method are separated by "---" lines.'
				: 'The note uses "## Ingredients" and "## Instructions" headings.'}
		</p>
	</fieldset>

	<label class="field">
		<span class="field-label">Description</span>
		<textarea rows="3" bind:value={description}></textarea>
	</label>

	<fieldset>
		<legend>Times and servings</legend>
		<div class="grid">
			<label><span>Prep (min)</span><input type="text" inputmode="numeric" bind:value={prepTime} /></label>
			<label><span>Cook (min)</span><input type="text" inputmode="numeric" bind:value={cookTime} /></label>
			<label><span>Total (min)</span><input type="text" inputmode="numeric" bind:value={totalTime} /></label>
			<label><span>Servings</span><input type="text" bind:value={servings} /></label>
		</div>
	</fieldset>

	<label class="field">
		<span class="field-label">Ingredients</span>
		<textarea class="list" rows="10" bind:value={ingredients} placeholder={'*200 g* flour\n*2* eggs\n## Topping\n*1* lemon'}></textarea>
		<p class="hint">One item per line. A line that starts with "## " starts a group. Put an amount in *stars* to make it scale.</p>
	</label>

	<label class="field">
		<span class="field-label">Steps</span>
		<textarea class="list" rows="10" bind:value={steps}></textarea>
		<p class="hint">One step per line.</p>
	</label>

	<label class="field">
		<span class="field-label">Notes</span>
		<textarea rows="4" bind:value={notes}></textarea>
		<p class="hint">Markdown.</p>
	</label>

	{#if errorMessage}<p class="error" role="alert">{errorMessage}</p>{/if}

	<div class="bar">
		<button type="submit" class="btn primary" disabled={busy || title.trim() === ''}>{busy ? 'Creating…' : 'Create recipe'}</button>
		<a class="btn" href="/">Cancel</a>
	</div>
</form>
