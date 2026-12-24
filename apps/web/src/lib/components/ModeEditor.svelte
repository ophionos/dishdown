<script lang="ts">
	import { PANTRY_COVERAGE_FIELD, SCORING_DIRECTIONS, type FieldFilter, type FilterableType, type ScoringRule } from '@dishdown/core';
	import { MAX_FILTERS, MAX_MODE_NAME, MAX_RULES, type ModeField, type ModeView } from '#lib/suggest-types.ts';
	import { t } from '#lib/i18n/use.svelte.ts';
	import {
		fieldType,
		fromFilter,
		moveItem,
		needsValue,
		operatorsFor,
		toFilter,
		toRule,
		withField,
		type DraftFilter,
		type DraftRule
	} from '#lib/client/mode-draft.ts';
	import Icon from './Icon.svelte';

	let {
		mode,
		fields,
		tags,
		busy,
		onsave,
		oncancel
	}: {
		mode: ModeView;
		fields: ModeField[];
		tags: string[];
		busy: boolean;
		onsave: (change: { name: string; isDefault: boolean; filters: FieldFilter[]; rules: ScoringRule[] }) => void;
		oncancel: () => void;
	} = $props();

	// The editor is keyed by mode id, so these copies start from the mode once.
	// svelte-ignore state_referenced_locally
	let name = $state(mode.name);
	// svelte-ignore state_referenced_locally
	let isDefault = $state(mode.isDefault);
	// svelte-ignore state_referenced_locally
	let filters = $state<DraftFilter[]>(mode.filters.map(fromFilter));
	// svelte-ignore state_referenced_locally
	let rules = $state<DraftRule[]>(mode.rules.map((r) => ({ ...r })));
	let problem = $state('');

	const uid = $props.id();
	const propertyKeys = $derived(fields.map((f) => f.key));

	function valuesOf(field: string): string[] {
		return fields.find((f) => f.key === field)?.values ?? [];
	}

	/** The UI text for an operator; core's English label for an id the text does not have. */
	function operatorLabel(type: FilterableType, operator: { id: string; label: string }): string {
		const labels: Partial<Record<string, string>> = t().modes.operators[type];
		return labels[operator.id] ?? operator.label;
	}

	function setField(i: number, field: string): void {
		filters[i] = withField(filters[i]!, field, fields);
	}

	function setOperator(i: number, operator: string): void {
		filters[i] = { ...filters[i]!, operator };
	}

	function addFilter(): void {
		filters.push({ field: '', operator: 'eq', a: '', b: '' });
	}

	function addRule(): void {
		rules.push({ field: '', direction: 'favor-high' });
	}

	function save(event: SubmitEvent): void {
		event.preventDefault();
		problem = '';
		const out: FieldFilter[] = [];
		for (const d of filters) {
			if (d.field === '') continue; // an unfinished row is not a filter
			const f = toFilter(d, fields);
			if (typeof f === 'string') {
				problem = t().modes.filterInvalid(d.field, f);
				return;
			}
			out.push(f);
		}
		const outRules = rules.filter((r) => r.field.trim() !== '').map(toRule);
		onsave({ name: name.trim(), isDefault, filters: out, rules: outRules });
	}
</script>

<form class="editor" onsubmit={save}>
	<div class="row">
		<label class="name">
			<span>{t().modes.name}</span>
			<input type="text" bind:value={name} required maxlength={MAX_MODE_NAME} />
		</label>
		<label class="check"><input type="checkbox" bind:checked={isDefault} /> {t().modes.useAsDefault}</label>
	</div>

	<fieldset>
		<legend>{t().modes.filters} <span class="hint">{t().modes.filtersHint}</span></legend>
		{#each filters as f, i (i)}
			{const type = $derived(fieldType(f.field, fields))}
			<div class="line">
				<select aria-label={t().modes.field} value={f.field} onchange={(e) => setField(i, e.currentTarget.value)}>
					<option value="" disabled>{t().modes.chooseField}</option>
					<optgroup label={t().modes.properties}>
						{#each propertyKeys as key (key)}<option value={key}>{key}</option>{/each}
					</optgroup>
					<optgroup label={t().modes.tags}>
						{#each tags as tag (tag)}<option value={`#${tag}`}>#{tag}</option>{/each}
					</optgroup>
				</select>
				<select aria-label={t().modes.condition} value={f.operator} onchange={(e) => setOperator(i, e.currentTarget.value)}>
					{#each operatorsFor(type) as o (o.id)}<option value={o.id}>{operatorLabel(type, o)}</option>{/each}
				</select>
				{#if needsValue(f.operator)}
					{#if f.operator === 'between'}
						<input aria-label={t().modes.from} type={type === 'date' ? 'date' : 'number'} step="any" bind:value={filters[i]!.a} />
						<span>{t().modes.and}</span>
						<input aria-label={t().modes.to} type={type === 'date' ? 'date' : 'number'} step="any" bind:value={filters[i]!.b} />
					{:else if f.operator === 'within-last' || f.operator === 'not-within-last'}
						<input aria-label={t().modes.days} type="number" min="0" step="1" bind:value={filters[i]!.a} />
						<span>{t().modes.daysUnit}</span>
					{:else if f.operator === 'before' || f.operator === 'after' || (f.operator === 'eq' && type === 'date')}
						<input aria-label={t().modes.date} type="date" bind:value={filters[i]!.a} />
					{:else if f.operator === 'gt' || f.operator === 'lt' || (f.operator === 'eq' && type === 'number')}
						<input aria-label={t().modes.number} type="number" step="any" bind:value={filters[i]!.a} />
					{:else if f.operator === 'eq' && type === 'boolean'}
						<select aria-label={t().modes.value} bind:value={filters[i]!.a}>
							<option value="true">{t().modes.yes}</option>
							<option value="false">{t().modes.no}</option>
						</select>
					{:else}
						<input
							aria-label={f.operator === 'one-of' ? t().modes.values : t().modes.text}
							type="text"
							maxlength="200"
							list={`${uid}-values-${i}`}
							placeholder={f.operator === 'one-of' ? 'a, b, c' : ''}
							bind:value={filters[i]!.a}
						/>
						<datalist id={`${uid}-values-${i}`}>
							{#each valuesOf(f.field) as v (v)}<option value={v}></option>{/each}
						</datalist>
					{/if}
				{/if}
				<button type="button" class="icon-btn ghost small" aria-label={t().modes.removeFilter} title={t().common.remove} onclick={() => filters.splice(i, 1)}>
					<Icon name="close" />
				</button>
			</div>
		{/each}
		{#if filters.length < MAX_FILTERS}
			<button type="button" class="link-btn" onclick={addFilter}>{t().modes.addFilter}</button>
		{/if}
	</fieldset>

	<fieldset>
		<legend>{t().modes.rules} <span class="hint">{t().modes.rulesHint}</span></legend>
		{#each rules as r, i (i)}
			<div class="line">
				<span class="rank">{i + 1}.</span>
				<select aria-label={t().modes.property} value={r.field} onchange={(e) => (rules[i] = { ...r, field: e.currentTarget.value })}>
					<option value="" disabled>{t().modes.chooseProperty}</option>
					{#each propertyKeys as key (key)}<option value={key}>{key === PANTRY_COVERAGE_FIELD ? t().modes.pantryCoverage : key}</option>{/each}
				</select>
				<label class="prefer">
					<span>{t().modes.prefer}</span>
					<select bind:value={rules[i]!.direction}>
						{#each SCORING_DIRECTIONS as d (d)}
							<option value={d}>{t().modes.direction(r.field, r.field ? fieldType(r.field, fields) : null, d)}</option>
						{/each}
					</select>
				</label>
				<button type="button" class="icon-btn ghost small" aria-label={t().common.moveUp} title={t().common.moveUp} disabled={i === 0} onclick={() => (rules = moveItem(rules, i, -1))}>
					<span class="arrow up"><Icon name="back" /></span>
				</button>
				<button
					type="button"
					class="icon-btn ghost small"
					aria-label={t().common.moveDown}
					title={t().common.moveDown}
					disabled={i === rules.length - 1}
					onclick={() => (rules = moveItem(rules, i, 1))}
				>
					<span class="arrow down"><Icon name="back" /></span>
				</button>
				<button type="button" class="icon-btn ghost small" aria-label={t().modes.removeRule} title={t().common.remove} onclick={() => rules.splice(i, 1)}>
					<Icon name="close" />
				</button>
			</div>
		{/each}
		{#if rules.length < MAX_RULES}
			<button type="button" class="link-btn" onclick={addRule}>{t().modes.addRule}</button>
		{/if}
	</fieldset>

	{#if problem}<p class="error" role="alert">{problem}</p>{/if}
	<div class="row">
		<button type="submit" class="btn small primary" disabled={busy || name.trim() === ''}>{busy ? t().common.saving : t().common.save}</button>
		<button type="button" class="btn small" onclick={oncancel}>{t().common.cancel}</button>
	</div>
</form>

<style>
	.editor {
		display: grid;
		gap: 0.75rem;
		margin-top: 0.6rem;
		padding: 0.85rem;
		border: 1px solid var(--border-strong);
		border-radius: var(--radius);
		background: var(--surface-2);
	}

	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: 0.5rem 1rem;
	}

	label {
		display: grid;
		gap: 0.25rem;
		font-size: 0.9rem;
		font-weight: 550;
	}

	label.check,
	label.prefer {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		font-weight: 500;
	}

	.name {
		flex: 1;
		min-width: 12rem;
	}

	fieldset {
		display: grid;
		gap: 0.45rem;
		margin: 0;
		padding: 0.6rem 0.75rem;
		border: 1px solid var(--border);
		border-radius: var(--radius-s);
		min-width: 0;
	}

	legend {
		padding: 0 0.3rem;
		font-weight: 650;
	}

	.hint {
		margin-left: 0.3rem;
		color: var(--text-muted);
		font-weight: 400;
		font-size: 0.85rem;
	}

	.line {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem;
	}

	.rank {
		color: var(--text-muted);
		font-variant-numeric: tabular-nums;
	}

	input,
	select {
		min-height: var(--control-h-s);
		max-width: 100%;
		padding-top: 0.3rem;
		padding-bottom: 0.3rem;
		font-size: 0.9rem;
	}

	input[type='checkbox'] {
		min-height: 0;
	}

	input[type='number'] {
		width: 7rem;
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

	.link-btn {
		justify-self: start;
		border: 0;
		background: none;
		color: var(--accent);
		font-weight: 600;
		font-size: 0.875rem;
		padding: 0.2rem 0;
		cursor: pointer;
	}

	.error {
		margin: 0;
		color: var(--done);
		font-weight: 550;
	}
</style>
