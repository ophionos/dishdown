<script lang="ts">
	import { invalidate, invalidateAll } from '$app/navigation';
	import { MAX_MODE_NAME, type ModeOp, type ModesData, type ModeView } from '#lib/suggest-types.ts';
	import { ListRequestError, postOp } from '#lib/client/grocery-client.ts';
	import { errorText } from '#lib/client/error-text.ts';
	import { fieldType } from '#lib/client/mode-draft.ts';
	import { modeName } from '#lib/client/mode-name.ts';
	import ModeEditor from '#lib/components/ModeEditor.svelte';
	import { can } from '#lib/client/role.svelte.ts';
	import Icon from '#lib/components/Icon.svelte';
	import ShareLinks from '#lib/components/ShareLinks.svelte';
	import FeedTokens from '#lib/components/FeedTokens.svelte';
	import ApiTokens from '#lib/components/ApiTokens.svelte';
	import NutritionSources from '#lib/components/NutritionSources.svelte';
	import TrashList from '#lib/components/TrashList.svelte';
	import { applyTheme, themeChoice } from '#lib/client/theme.svelte.ts';
	import { THEMES } from '#lib/theme.ts';
	import { applyUnits, currentUnits } from '#lib/client/units.svelte.ts';
	import { UNIT_SYSTEMS } from '@dishdown/core';
	import { LANGUAGE_NAMES, LANGUAGES } from '#lib/i18n/languages.ts';
	import { applyLanguage, currentLanguage, t } from '#lib/i18n/use.svelte.ts';
	import { FEATURES, FEATURE_NEEDS, type Feature } from '#lib/feature-types.ts';
	import { CLOCK_FORMATS, type ClockFormat, type SettingsOp } from '#lib/settings-types.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const theme = $derived(themeChoice.chosen ?? data.theme);

	function themeHint(value: string): string | null {
		if (value === 'amoled') return t().settings.amoledHint;
		if (value === 'eink') return t().settings.einkHint;
		return null;
	}

	// Writable derived: follows the load data and takes what each POST answers with.
	let suggester = $derived<ModesData>(data.suggester);
	let busy = $state(false);
	// The error itself, not its text: the text follows a language switch on this page.
	let failure = $state<unknown>(null);
	const errorMessage = $derived(failureText(failure));
	// The clock fieldset's own error, so a modes error does not show there too.
	let clockFailure = $state<unknown>(null);
	const clockErrorMessage = $derived(failureText(clockFailure));

	function failureText(e: unknown): string {
		return e === null ? '' : e instanceof ListRequestError && e.status === 0 ? t().settings.offline : errorText(currentLanguage(), e);
	}
	let editing = $state<string | null>(null);
	let confirm = $state<string | null>(null);
	let newName = $state('');

	async function run(op: ModeOp): Promise<boolean> {
		busy = true;
		failure = null;
		try {
			suggester = await postOp<ModesData>('/api/suggest/modes', op);
			return true;
		} catch (e) {
			failure = e;
			await invalidate('dishdown:settings');
			return false;
		} finally {
			busy = false;
		}
	}

	async function setClock(format: ClockFormat): Promise<void> {
		busy = true;
		clockFailure = null;
		try {
			const op: SettingsOp = { op: 'setClockFormat', format };
			await postOp<{ clockFormat: ClockFormat }>('/api/settings', op);
		} catch (e) {
			clockFailure = e;
		} finally {
			busy = false;
		}
		// Also after a failure: the radios go back to what the server holds.
		await invalidate('dishdown:display');
	}

	// The features fieldset's own error and busy flag (#124).
	let featureFailure = $state<unknown>(null);
	const featureErrorMessage = $derived(failureText(featureFailure));
	let featureBusy = $state(false);

	/** Why a feature's checkbox is disabled, or null: a need that is not effective, or AI import without a server setting. */
	function featureReason(feature: Feature): string | null {
		const need = FEATURE_NEEDS[feature].find((n) => !data.features[n]);
		if (need !== undefined) return t().settings.featureNeeds(t().settings.featureLabels[need]);
		if (feature === 'aiImport' && !data.aiAvailable) return t().settings.featureNoAi;
		return null;
	}

	async function setFeature(feature: Feature, on: boolean): Promise<void> {
		featureBusy = true;
		featureFailure = null;
		try {
			const op: SettingsOp = { op: 'setFeature', feature, on };
			await postOp('/api/settings', op);
		} catch (e) {
			featureFailure = e;
		} finally {
			featureBusy = false;
		}
		// Also after a failure: the checkboxes go back to what the server holds, and the nav follows.
		await invalidateAll();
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
		const rules = m.rules.map((r) => t().modes.direction(r.field, fieldType(r.field, suggester.fields), r.direction));
		const filters = m.filters.length === 0 ? '' : ` · ${t().settings.filterCount(m.filters.length)}`;
		return (rules.length ? rules.join(' › ') : t().settings.noRules) + filters;
	}
</script>

<svelte:head>
	<title>{t().settings.title} · Dishdown: Redom Kitchen</title>
</svelte:head>

<div class="page">
	<h1>{t().settings.title}</h1>

	<section aria-labelledby="appearance-title">
		<h2 id="appearance-title">{t().settings.appearance}</h2>
		<fieldset class="themes">
			<legend>{t().settings.theme}</legend>
			<p class="intro">{t().settings.themeIntro}</p>
			{#each THEMES as value (value)}
				{const hint = $derived(themeHint(value))}
				<label class="theme-option">
					<input type="radio" name="theme" {value} checked={theme === value} onchange={() => applyTheme(value)} />
					<span>{t().settings.themes[value]}</span>
					{#if hint}<span class="hint">{hint}</span>{/if}
				</label>
			{/each}
		</fieldset>
		<fieldset class="themes">
			<legend>{t().settings.language}</legend>
			<p class="intro">{t().settings.languageIntro}</p>
			{#each LANGUAGES as lang (lang)}
				<label class="theme-option">
					<input type="radio" name="language" value={lang} checked={currentLanguage() === lang} onchange={() => applyLanguage(lang)} />
					<!-- Each language in its own words, so a reader of it can find it. -->
					<span lang={lang}>{LANGUAGE_NAMES[lang]}</span>
				</label>
			{/each}
		</fieldset>
		<fieldset class="themes">
			<legend>{t().settings.units}</legend>
			<p class="intro">{t().settings.unitsIntro}</p>
			{#each UNIT_SYSTEMS as system (system)}
				<label class="theme-option">
					<input type="radio" name="units" value={system} checked={currentUnits() === system} onchange={() => applyUnits(system)} />
					<span>{t().settings.unitSystems[system]}</span>
				</label>
			{/each}
		</fieldset>
		{#if can.change}
		<fieldset class="themes">
			<legend>{t().settings.clock}</legend>
			<p class="intro">{t().settings.clockIntro}</p>
			{#each CLOCK_FORMATS as format (format)}
				<label class="theme-option">
					<input type="radio" name="clock" value={format} checked={data.clockFormat === format} disabled={busy} onchange={() => setClock(format)} />
					<span>{t().settings.clockFormats[format]}</span>
				</label>
			{/each}
			{#if clockErrorMessage}<p class="error" role="alert">{clockErrorMessage}</p>{/if}
		</fieldset>
		{/if}
	</section>

	{#if !can.change}
		<p class="intro" role="status">{t().settings.readOnlyNote}</p>
	{:else}
	<section aria-labelledby="features-title">
		<h2 id="features-title">{t().settings.features}</h2>
		<p class="intro">{t().settings.featuresIntro}</p>
		<div class="features">
			{#each FEATURES as feature (feature)}
				{const reason = $derived(featureReason(feature))}
				<label class={['theme-option feature-option', { disabled: reason !== null }]}>
					<input
						type="checkbox"
						checked={data.ownFeatures[feature]}
						disabled={featureBusy || reason !== null}
						aria-describedby={`feature-${feature}-hint`}
						onchange={(e) => setFeature(feature, e.currentTarget.checked)}
					/>
					<span class="feature-text">
						<span>{t().settings.featureLabels[feature]}</span>
						<span class="hint" id={`feature-${feature}-hint`}>{reason ?? t().settings.featureHints[feature]}</span>
					</span>
				</label>
			{/each}
		</div>
		{#if featureErrorMessage}<p class="error" role="alert">{featureErrorMessage}</p>{/if}
	</section>

	{#if data.features.suggest}
		<section aria-labelledby="modes-title">
			<h2 id="modes-title">{t().settings.modes}</h2>
			<p class="intro">{t().settings.modesIntro}</p>

			{#if errorMessage}<p class="error" role="alert">{errorMessage}</p>{/if}

			<ol class="modes">
				{#each suggester.modes as m, i (m.id)}
					{const shownName = $derived(modeName(m, t().modes.builtinNames))}
					<li class="mode">
						<div class="head">
							<div class="title">
								<strong>{shownName}</strong>
								{#if m.isDefault}<span class="badge">{t().settings.defaultMode}</span>{/if}
								{#if m.isBuiltin}<span class="badge muted">{t().settings.builtIn}</span>{/if}
								<p class="summary">{summary(m)}</p>
							</div>
							<div class="actions">
								<button
									type="button"
									class="icon-btn ghost small"
									aria-label={t().settings.moveModeUp(shownName)}
									title={t().common.moveUp}
									disabled={busy || i === 0}
									onclick={() => run({ op: 'moveMode', id: m.id, offset: -1 })}
								>
									<span class="arrow up"><Icon name="back" /></span>
								</button>
								<button
									type="button"
									class="icon-btn ghost small"
									aria-label={t().settings.moveModeDown(shownName)}
									title={t().common.moveDown}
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
									{t().common.edit}
								</button>
								{#if m.isBuiltin}
									<button
										type="button"
										class="btn small"
										disabled={busy}
										onclick={() => twoClick(m.id, { op: 'resetMode', id: m.id })}
										onblur={() => (confirm = null)}
									>
										{confirm === `resetMode:${m.id}` ? t().settings.confirmReset : t().common.reset}
									</button>
								{:else}
									<button
										type="button"
										class="btn small danger"
										disabled={busy}
										onclick={() => twoClick(m.id, { op: 'deleteMode', id: m.id })}
										onblur={() => (confirm = null)}
									>
										{confirm === `deleteMode:${m.id}` ? t().settings.confirmDelete : t().common.delete}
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
					<span class="visually-hidden">{t().settings.newModeName}</span>
					<input type="text" placeholder={t().settings.newModeName} maxlength={MAX_MODE_NAME} bind:value={newName} />
				</label>
				<button type="submit" class="btn primary" disabled={busy || newName.trim() === ''}>{t().settings.addMode}</button>
			</form>
		</section>
	{/if}

	{#if data.features.share}
		<section class="shares" aria-labelledby="shares-title">
			<h2 id="shares-title">{t().settings.shares}</h2>
			<p class="intro">{t().settings.sharesIntro}</p>
			<ShareLinks slug={null} links={data.shares} />
		</section>
	{/if}

	{#if data.features.plan}
		<section aria-labelledby="feed-title">
			<h2 id="feed-title">{t().settings.feed}</h2>
			<p class="intro">{t().settings.feedIntro}</p>
			<FeedTokens tokens={data.feedTokens} />
		</section>
	{/if}

	<section aria-labelledby="api-title">
		<h2 id="api-title">{t().settings.api}</h2>
		<p class="intro">{t().settings.apiIntro}</p>
		<ApiTokens tokens={data.apiTokens} />
	</section>

	{#if data.features.nutrition && data.nutrition}
		<section aria-labelledby="nutrition-title">
			<h2 id="nutrition-title">{t().nutritionSources.title}</h2>
			<p class="intro">{t().nutritionSources.intro}</p>
			<NutritionSources data={data.nutrition} />
		</section>
	{/if}

	<section aria-labelledby="trash-title">
		<h2 id="trash-title">{t().trash.title}</h2>
		<p class="intro">{t().trash.intro}</p>
		<TrashList entries={data.trash} />
	</section>
	{/if}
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

	.themes + .themes {
		margin-top: 1.5rem;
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

	.features {
		display: grid;
		gap: 0.4rem;
	}

	.feature-option {
		padding-block: 0.4rem;
	}

	.feature-option.disabled {
		cursor: default;
	}

	.feature-text {
		display: grid;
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
