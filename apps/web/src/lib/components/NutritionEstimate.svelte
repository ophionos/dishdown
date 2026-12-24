<script lang="ts">
	// The nutrition estimate of the edit form (#44). It reads the note as saved
	// (POST /api/nutrition, op `estimate`) and writes nothing to it: "Use these
	// values" hands the numbers to the form, and the normal save writes them.
	// Choosing a food or a weight changes only nutrition/mapping.json, then the
	// estimate runs again. It sits inside the edit <form>: every button is
	// type="button", and Enter in its inputs runs its own action, not the save.
	import { ListRequestError, postOp } from '#lib/client/grocery-client.ts';
	import { errorText } from '#lib/client/error-text.ts';
	import { attributionRefs, estimateFormValues, lineText, shownValues } from '#lib/client/nutrition-estimate.ts';
	import type { NUTRITION_KEYS } from '#lib/client/edit-form.ts';
	import { currentLanguage, t } from '#lib/i18n/use.svelte.ts';
	import {
		MAX_GRAMS,
		MAX_QUERY,
		type NutrientKey,
		type NutritionAnswer,
		type NutritionAnswerLine,
		type NutritionFood,
		type NutritionOp,
		type NutritionSearchAnswer
	} from '#lib/nutrition-types.ts';

	let {
		path,
		onuse
	}: {
		path: string;
		onuse: (values: Partial<Record<(typeof NUTRITION_KEYS)[number], string>>) => void;
	} = $props();

	const NUTRIENTS: readonly NutrientKey[] = ['energyKcal', 'protein', 'fat', 'carbs', 'fibre', 'salt'];

	let answer = $state<NutritionAnswer | null>(null);
	let busy = $state(false);
	let used = $state(false);
	// The error itself, not its text: the text follows a language switch.
	let failure = $state<unknown>(null);
	const errorMessage = $derived(
		failure === null ? '' : failure instanceof ListRequestError && failure.status === 0 ? t().nutrition.offline : errorText(currentLanguage(), failure)
	);

	// One open line at a time: its search, or its weight form.
	let searchAt = $state<number | null>(null);
	let searchSource = $state('');
	let searchQuery = $state('');
	let results = $state<{ source: string; foods: NutritionFood[] } | null>(null);
	let weightAt = $state<number | null>(null);
	let weightText = $state('');
	let weightUnit = $state('');
	let weightError = $state(false);

	const shown = $derived(answer ? shownValues(answer) : null);
	const credits = $derived(answer ? attributionRefs(answer, results ? [results.source] : []) : []);
	const titleOf = (id: string | null) => answer?.enabled.find((s) => s.id === id)?.title ?? id ?? '';

	function number(n: number, digits: number): string {
		return new Intl.NumberFormat(currentLanguage(), { maximumFractionDigits: digits }).format(n);
	}

	function valueText(key: NutrientKey, v: number | null): string {
		if (v === null) return '–';
		return key === 'energyKcal' ? `${number(v, 0)} kcal` : `${number(v, 1)} g`;
	}

	async function post<T>(op: NutritionOp): Promise<T> {
		return postOp<T>('/api/nutrition', op);
	}

	async function estimate(): Promise<void> {
		busy = true;
		failure = null;
		try {
			answer = await post<NutritionAnswer>({ op: 'estimate', path });
			used = false;
		} catch (e) {
			failure = e;
		} finally {
			busy = false;
		}
	}

	/** One change of mapping.json, then the estimate again. */
	async function change(op: NutritionOp): Promise<void> {
		busy = true;
		failure = null;
		try {
			await post<{ ok: true }>(op);
			closeLine();
		} catch (e) {
			failure = e;
			busy = false;
			return;
		}
		await estimate();
	}

	function closeLine(): void {
		searchAt = null;
		results = null;
		weightAt = null;
		weightError = false;
	}

	function openSearch(i: number, line: NutritionAnswerLine): void {
		closeLine();
		searchAt = i;
		searchQuery = line.key;
		searchSource = line.source ?? answer?.enabled[0]?.id ?? '';
	}

	async function search(): Promise<void> {
		const query = searchQuery.trim();
		if (!query || !searchSource) return;
		busy = true;
		failure = null;
		try {
			const found = await post<NutritionSearchAnswer>({ op: 'search', source: searchSource, query });
			results = { source: searchSource, foods: found.candidates };
		} catch (e) {
			failure = e;
		} finally {
			busy = false;
		}
	}

	function weightUnits(line: NutritionAnswerLine): { unit: string; label: string }[] {
		const out: { unit: string; label: string }[] = [];
		if (line.unit === '') out.push({ unit: '', label: t().nutrition.perPiece });
		else if (line.unit !== 'ml') out.push({ unit: line.unit, label: t().nutrition.perUnit(line.unit) });
		if (line.volume) out.push({ unit: 'ml', label: t().nutrition.perMl });
		return out;
	}

	function openWeight(i: number, line: NutritionAnswerLine): void {
		closeLine();
		weightAt = i;
		weightText = '';
		weightUnit = weightUnits(line)[0]?.unit ?? '';
	}

	async function saveWeight(line: NutritionAnswerLine): Promise<void> {
		const grams = Number(weightText.trim().replace(',', '.'));
		if (!weightText.trim() || !Number.isFinite(grams) || grams <= 0 || grams > MAX_GRAMS) {
			weightError = true;
			return;
		}
		await change({ op: 'weight', key: line.key, unit: weightUnit, grams });
	}

	function onEnter(event: KeyboardEvent, action: () => void): void {
		// Enter in these inputs must not save the edit form around them.
		if (event.key !== 'Enter') return;
		event.preventDefault();
		action();
	}

	function use(): void {
		if (!answer) return;
		onuse(estimateFormValues(answer));
		used = true;
	}
</script>

<div class="nutrition-estimate">
	<button type="button" class="btn" disabled={busy} onclick={estimate}>
		{busy && !answer ? t().nutrition.estimating : t().nutrition.estimate}
	</button>

	{#if errorMessage}<p class="error" role="alert">{errorMessage}</p>{/if}

	{#if answer && shown}
		<section class="panel" aria-labelledby="nutrition-estimate-title" aria-busy={busy}>
			<h3 id="nutrition-estimate-title">{t().nutrition.heading}</h3>
			<p class="hint">{t().nutrition.intro}</p>
			{#if answer.mappingInvalid}<p class="notice" role="alert">{t().nutrition.mappingInvalid}</p>{/if}
			{#if answer.enabled.length === 0}<p class="notice">{t().nutrition.noSources}</p>{/if}

			<p class="basis">{shown.perServing && answer.servings !== null ? t().nutrition.perServing(answer.servings) : t().nutrition.total}</p>
			<dl class="values">
				{#each NUTRIENTS as key (key)}
					{const partial = $derived(answer.incomplete.includes(key))}
					<div>
						<dt>{t().nutrition.labels[key]}</dt>
						<dd>
							{valueText(key, shown.values[key])}{#if partial}<span class="mark" title={t().nutrition.incompleteMark}>*</span><span class="visually-hidden"
									>({t().nutrition.incompleteMark})</span
								>{/if}
						</dd>
					</div>
				{/each}
			</dl>
			{#if answer.incomplete.length > 0}<p class="hint">{t().nutrition.incomplete}</p>{/if}

			<div class="use">
				<button type="button" class="btn primary small" disabled={busy || !shown.perServing} onclick={use}>{t().nutrition.useValues}</button>
				<span class="hint" role="status">{used ? t().nutrition.used : shown.perServing ? t().nutrition.useHint : t().nutrition.useNeedsServings}</span>
			</div>

			<h4>{t().nutrition.lines}</h4>
			<ul class="lines">
				{#each answer.lines as line, i (i)}
					<li class={line.status}>
						<span class="text">{lineText(line.text)}</span>
						{#if line.status === 'counted'}
							<span class="status">
								{t().nutrition.counted(number(line.grams ?? 0, 1))}
								<strong>{line.food?.name}</strong> · {titleOf(line.source)}
							</span>
							<span class="actions">
								<button type="button" class="btn small" disabled={busy} onclick={() => openSearch(i, line)}>{t().nutrition.change}</button>
								<button
									type="button"
									class="btn small"
									disabled={busy}
									onclick={() => line.source && change({ op: 'unmap', key: line.key, source: line.source })}>{t().nutrition.removeMatch}</button
								>
							</span>
						{:else if line.status === 'noAmount'}
							<span class="status">{t().nutrition.noAmount}</span>
						{:else if line.status === 'noGrams'}
							<span class="status">
								{t().nutrition.noGrams}
								{#if line.food}<strong>{line.food.name}</strong> · {titleOf(line.source)}{/if}
							</span>
							{#if weightAt === i}
								<span class="weight">
									<label>
										<span class="visually-hidden">{t().nutrition.grams}</span>
										<input
											type="text"
											inputmode="decimal"
											placeholder={t().nutrition.grams}
											bind:value={weightText}
											aria-invalid={weightError ? 'true' : undefined}
											onkeydown={(e) => onEnter(e, () => saveWeight(line))}
										/>
									</label>
									<span class="unit">g</span>
									<select bind:value={weightUnit} aria-label={t().nutrition.grams}>
										{#each weightUnits(line) as u (u.unit)}<option value={u.unit}>{u.label}</option>{/each}
									</select>
									<button type="button" class="btn small primary" disabled={busy} onclick={() => saveWeight(line)}>{t().nutrition.saveWeight}</button>
									<button type="button" class="btn small" onclick={closeLine}>{t().nutrition.close}</button>
								</span>
								{#if weightError}<span class="hint" role="alert">{t().nutrition.gramsInvalid}</span>{/if}
							{:else}
								<span class="actions">
									<button type="button" class="btn small" disabled={busy} onclick={() => openWeight(i, line)}>{t().nutrition.giveWeight}</button>
									<button type="button" class="btn small" disabled={busy} onclick={() => openSearch(i, line)}>{t().nutrition.change}</button>
								</span>
							{/if}
						{:else}
							<span class="status">{t().nutrition.noMatch}</span>
							{#if line.proposals.length > 0}
								<span class="proposals">
									<span class="hint">{t().nutrition.proposals}:</span>
									{#each line.proposals as p (`${p.source}:${p.food.id}`)}
										<button
											type="button"
											class="btn small proposal"
											disabled={busy}
											aria-label={t().nutrition.choose(p.food.name, titleOf(p.source))}
											onclick={() => change({ op: 'map', key: line.key, source: p.source, id: p.food.id })}
										>
											{p.food.name} <span class="src">· {titleOf(p.source)}</span>
										</button>
									{/each}
								</span>
							{/if}
							{#if searchAt !== i}
								<span class="actions">
									<button type="button" class="btn small" disabled={busy || answer.enabled.length === 0} onclick={() => openSearch(i, line)}
										>{t().nutrition.search}</button
									>
								</span>
							{/if}
						{/if}

						{#if searchAt === i}
							<span class="search">
								<label>
									<span class="visually-hidden">{t().nutrition.searchFood}</span>
									<input type="text" maxlength={MAX_QUERY} bind:value={searchQuery} onkeydown={(e) => onEnter(e, search)} />
								</label>
								<select bind:value={searchSource} aria-label={t().nutrition.searchSource}>
									{#each answer.enabled as s (s.id)}<option value={s.id}>{s.title}</option>{/each}
								</select>
								<button type="button" class="btn small primary" disabled={busy || !searchQuery.trim()} onclick={search}>{t().nutrition.search}</button>
								<button type="button" class="btn small" onclick={closeLine}>{t().nutrition.close}</button>
							</span>
							{#if results}
								{const found = $derived(results)}
								{#if found.foods.length === 0}
									<span class="hint">{t().nutrition.noResults}</span>
								{:else}
									<ul class="results">
										{#each found.foods as f (f.id)}
											<li>
												<button
													type="button"
													class="btn small proposal"
													disabled={busy}
													aria-label={t().nutrition.choose(f.name, titleOf(found.source))}
													onclick={() => change({ op: 'map', key: line.key, source: found.source, id: f.id })}
												>
													{f.name} <span class="src">· {f.group}</span>
												</button>
											</li>
										{/each}
									</ul>
								{/if}
							{/if}
						{/if}
					</li>
				{/each}
			</ul>

			{#if credits.length > 0}
				<h4>{t().nutrition.sources}</h4>
				<ul class="credits">
					{#each credits as c (c.id)}<li>{c.attribution}</li>{/each}
				</ul>
			{/if}
		</section>
	{/if}
</div>

<style>
	.nutrition-estimate {
		margin: 1rem 0 0;
	}

	.panel {
		margin-top: 0.75rem;
		padding: 0.85rem 1rem;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface);
		min-width: 0;
	}

	h3 {
		margin: 0;
		font-size: 1.05rem;
	}

	h4 {
		margin: 1.1rem 0 0.4rem;
		font-size: 0.95rem;
	}

	.basis {
		margin: 0.75rem 0 0.4rem;
		font-weight: 600;
	}

	.values {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(7rem, 1fr));
		gap: 0.4rem 0.75rem;
		margin: 0;
	}

	.values div {
		min-width: 0;
	}

	.values dt {
		color: var(--text-muted);
		font-size: 0.85rem;
	}

	.values dd {
		margin: 0;
		font-weight: 650;
	}

	.mark {
		margin-left: 0.15rem;
		color: var(--warn);
	}

	.use {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem 0.75rem;
		margin-top: 0.75rem;
	}

	.use .hint {
		flex: 1 1 14rem;
		margin: 0;
	}

	.lines,
	.results,
	.credits {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.lines > li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.3rem 0.6rem;
		padding: 0.5rem 0;
		border-top: 1px solid var(--border);
		min-width: 0;
	}

	.text {
		flex: 1 1 100%;
		font-family: var(--font-mono);
		font-size: 0.88rem;
		overflow-wrap: anywhere;
	}

	.status {
		flex: 1 1 12rem;
		min-width: 0;
		font-size: 0.9rem;
		overflow-wrap: anywhere;
	}

	li:not(.counted) > .status {
		color: var(--text-muted);
	}

	.actions,
	.proposals,
	.weight,
	.search {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.3rem;
		min-width: 0;
		max-width: 100%;
	}

	.proposals,
	.search {
		flex: 1 1 100%;
	}

	.weight label,
	.search label {
		flex: 1 1 8rem;
		min-width: 0;
	}

	.weight input,
	.search input,
	.weight select,
	.search select {
		min-width: 0;
		max-width: 100%;
	}

	.weight select,
	.search select {
		width: auto;
	}

	.proposal {
		max-width: 100%;
		white-space: normal;
		text-align: left;
		overflow-wrap: anywhere;
	}

	.src {
		color: var(--text-muted);
		font-weight: 400;
	}

	.results {
		flex: 1 1 100%;
		display: grid;
		gap: 0.3rem;
	}

	.credits li {
		color: var(--text-muted);
		font-size: 0.85rem;
		overflow-wrap: anywhere;
	}

	.credits li + li {
		margin-top: 0.25rem;
	}
</style>
