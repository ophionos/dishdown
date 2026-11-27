<script lang="ts">
	import { invalidate } from '$app/navigation';
	import { MAX_MODE_NAME, type ModeOp, type ModesData, type ModeView } from '#lib/suggest-types.ts';
	import { ListRequestError, postOp } from '#lib/client/grocery-client.ts';
	import { directionPhrase, fieldType } from '#lib/client/mode-draft.ts';
	import ModeEditor from '#lib/components/ModeEditor.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import ShareLinks from '#lib/components/ShareLinks.svelte';
	import { applyTheme, themeChoice } from '#lib/client/theme.svelte.ts';
	import type { Theme } from '#lib/theme.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const THEME_OPTIONS: { value: Theme; label: string; hint?: string }[] = [
		{ value: 'system', label: 'System' },
		{ value: 'light', label: 'Light' },
		{ value: 'dark', label: 'Dark' },
		{ value: 'amoled', label: 'AMOLED', hint: 'pure black' },
		{ value: 'eink', label: 'eInk', hint: 'high contrast, no motion' }
	];
	const theme = $derived(themeChoice.chosen ?? data.theme);

	// Writable derived: follows the load data and takes what each POST answers with.
	let suggester = $derived<ModesData>(data.suggester);
	let busy = $state(false);
	let errorMessage = $state('');
	let editing = $state<string | null>(null);
	let confirm = $state<string | null>(null);
	let newName = $state('');

	async function run(op: ModeOp): Promise<boolean> {
		busy = true;
		errorMessage = '';
		try {
			suggester = await postOp<ModesData>('/api/suggest/modes', op);
			return true;
		} catch (e) {
			errorMessage =
				e instanceof ListRequestError && e.status === 0
					? 'You are offline. Settings need a connection.'
					: e instanceof Error
						? e.message
						: String(e);
			await invalidate('dishdown:settings');
			return false;
		} finally {
			busy = false;
		}
	}

	async function create(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		const name = newName.trim();
		if (!name) return;
		if (await run({ op: 'createMode', name })) {
			newName = '';
			// Open the new mode: it is the last one.
			editing = suggester.modes.at(-1)?.id ?? null;
		}
	}

	async function twoClick(id: string, op: ModeOp): Promise<void> {
		const key = `${op.op}:${id}`;
		if (confirm !== key) {
			confirm = key;
			return;
		}
		confirm = null;
		if (await run(op)) editing = null;
	}

	function summary(m: ModeView): string {
		const rules = m.rules.map((r) => directionPhrase(r.field, fieldType(r.field, suggester.fields), r.direction));
		const filters = m.filters.length === 0 ? '' : ` · ${m.filters.length} filter${m.filters.length === 1 ? '' : 's'}`;
		return (rules.length ? rules.join(' › ') : 'No scoring rules') + filters;
	}
</script>

<svelte:head>
	<title>Settings · Dishdown: Redom Kitchen</title>
</svelte:head>

<div class="page">
	<h1>Settings</h1>

	<section aria-labelledby="appearance-title">
		<h2 id="appearance-title">Appearance</h2>
		<fieldset class="themes">
			<legend>Theme</legend>
			<p class="intro">Kept on this device. System follows the setting of your device.</p>
			{#each THEME_OPTIONS as option (option.value)}
				<label class="theme-option">
					<input
						type="radio"
						name="theme"
						value={option.value}
						checked={theme === option.value}
						onchange={() => applyTheme(option.value)}
					/>
					<span>{option.label}</span>
					{#if option.hint}<span class="hint">{option.hint}</span>{/if}
				</label>
			{/each}
		</fieldset>
	</section>

	<section aria-labelledby="modes-title">
		<h2 id="modes-title">Suggester modes</h2>
		<p class="intro">
			"Suggest" on the meal plan ranks recipes with a mode. Filters narrow the recipes; scoring rules rank what is
			left, and the top rule matters most. Built-in modes can be changed and reset, but not deleted.
		</p>

		{#if errorMessage}<p class="error" role="alert">{errorMessage}</p>{/if}

		<ol class="modes">
			{#each suggester.modes as m, i (m.id)}
				<li class="mode">
					<div class="head">
						<div class="title">
							<strong>{m.name}</strong>
							{#if m.isDefault}<span class="badge">Default</span>{/if}
							{#if m.isBuiltin}<span class="badge muted">Built-in</span>{/if}
							<p class="summary">{summary(m)}</p>
						</div>
						<div class="actions">
							<button
								type="button"
								class="icon-btn ghost small"
								aria-label={`Move ${m.name} up`}
								title="Move up"
								disabled={busy || i === 0}
								onclick={() => run({ op: 'moveMode', id: m.id, offset: -1 })}
							>
								<span class="arrow up"><Icon name="back" /></span>
							</button>
							<button
								type="button"
								class="icon-btn ghost small"
								aria-label={`Move ${m.name} down`}
								title="Move down"
								disabled={busy || i === suggester.modes.length - 1}
								onclick={() => run({ op: 'moveMode', id: m.id, offset: 1 })}
							>
								<span class="arrow down"><Icon name="back" /></span>
							</button>
							<button
								type="button"
								class="btn small"
								aria-expanded={editing === m.id}
								onclick={() => (editing = editing === m.id ? null : m.id)}
							>
								Edit
							</button>
							{#if m.isBuiltin}
								<button
									type="button"
									class="btn small"
									disabled={busy}
									onclick={() => twoClick(m.id, { op: 'resetMode', id: m.id })}
									onblur={() => (confirm = null)}
								>
									{confirm === `resetMode:${m.id}` ? 'Click again to reset' : 'Reset'}
								</button>
							{:else}
								<button
									type="button"
									class="btn small danger"
									disabled={busy}
									onclick={() => twoClick(m.id, { op: 'deleteMode', id: m.id })}
									onblur={() => (confirm = null)}
								>
									{confirm === `deleteMode:${m.id}` ? 'Click again to delete' : 'Delete'}
								</button>
							{/if}
						</div>
					</div>
					{#if editing === m.id}
						{#key m.id}
							<ModeEditor
								mode={m}
								fields={suggester.fields}
								tags={suggester.tags}
								{busy}
								onsave={async (change) => {
									if (await run({ op: 'updateMode', id: m.id, ...change })) editing = null;
								}}
								oncancel={() => (editing = null)}
							/>
						{/key}
					{/if}
				</li>
			{/each}
		</ol>

		<form class="create" onsubmit={create}>
			<label>
				<span class="visually-hidden">New mode name</span>
				<input type="text" placeholder="New mode name" maxlength={MAX_MODE_NAME} bind:value={newName} />
			</label>
			<button type="submit" class="btn primary" disabled={busy || newName.trim() === ''}>Add a mode</button>
		</form>
	</section>

	<section class="shares" aria-labelledby="shares-title">
		<h2 id="shares-title">Share links</h2>
		<p class="intro">
			Anyone with an active link can read that recipe, without the cook history. Create a link on the recipe page.
		</p>
		<ShareLinks slug={null} links={data.shares} />
	</section>
</div>

<style>
	.page {
		max-width: 52rem;
		margin: 0 auto;
		padding: 1.5rem var(--gutter) 2rem;
	}

	h1 {
		margin: 0 0 1rem;
	}

	h2 {
		margin: 0 0 0.4rem;
	}

	.shares {
		margin-top: 2.5rem;
	}

	section + section {
		margin-top: 2.5rem;
	}

	.themes {
		margin: 0;
		padding: 0;
		border: 0;
		display: grid;
		gap: 0.4rem;
	}

	.themes legend {
		padding: 0;
		font-weight: 650;
	}

	.themes .intro {
		margin: 0.2rem 0 0.4rem;
	}

	.theme-option {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		min-height: var(--control-h-s);
		padding: 0 0.85rem;
		border: 1px solid var(--border-strong);
		border-radius: var(--control-radius);
		background: var(--surface);
		cursor: pointer;
	}

	.theme-option:has(input:checked) {
		border-color: var(--accent);
		background: var(--accent-soft);
	}

	.theme-option:has(input:focus-visible) {
		outline: 3px solid var(--focus);
		outline-offset: 2px;
	}

	.theme-option input {
		margin: 0;
	}

	.hint {
		color: var(--text-muted);
		font-size: 0.85rem;
	}

	.intro {
		margin: 0 0 1rem;
		color: var(--text-muted);
	}

	.error {
		margin: 0 0 0.75rem;
		padding: 0.6rem 0.9rem;
		border-radius: var(--radius);
		background: var(--done-soft);
		color: var(--done);
		font-weight: 550;
	}

	.modes {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.6rem;
	}

	.mode {
		padding: 0.7rem 0.85rem;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface);
	}

	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		justify-content: space-between;
		gap: 0.5rem 1rem;
	}

	.title {
		flex: 1;
		min-width: 12rem;
	}

	.summary {
		margin: 0.2rem 0 0;
		color: var(--text-muted);
		font-size: 0.85rem;
	}

	.badge {
		margin-left: 0.4rem;
		padding: 0.05rem 0.45rem;
		border-radius: 999px;
		background: var(--accent-soft, var(--surface-2));
		color: var(--accent);
		font-size: 0.75rem;
		font-weight: 650;
	}

	.badge.muted {
		background: var(--surface-2);
		color: var(--text-muted);
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.3rem;
	}

	.arrow {
		display: inline-flex;
	}

	.arrow.up {
		transform: rotate(90deg);
	}

	.arrow.down {
		transform: rotate(-90deg);
	}

	.danger {
		color: var(--done);
	}

	.create {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-top: 1rem;
	}

	.create label {
		flex: 1;
		min-width: 12rem;
	}

	.create input {
		width: 100%;
	}
</style>
