<script lang="ts">
	import { SCORING_DIRECTIONS, type FieldFilter, type ScoringRule } from '@dishdown/core';
	import { MAX_FILTERS, MAX_MODE_NAME, MAX_RULES, type ModeField, type ModeView } from '#lib/suggest-types.ts';
	import {
		directionPhrase,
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
				problem = f;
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
			<span>Name</span>
			<input type="text" bind:value={name} required maxlength={MAX_MODE_NAME} />
		</label>
		<label class="check"><input type="checkbox" bind:checked={isDefault} /> Use as the default mode</label>
	</div>

	<fieldset>
		<legend>Filters <span class="hint">Narrow the recipes before scoring. All must match.</span></legend>
		{#each filters as f, i (i)}
			{@const type = fieldType(f.field, fields)}
			<div class="line">
				<select aria-label="Field" value={f.field} onchange={(e) => setField(i, e.currentTarget.value)}>
					<option value="" disabled>Choose a field</option>
					<optgroup label="Properties">
						{#each propertyKeys as key (key)}<option value={key}>{key}</option>{/each}
					</optgroup>
					<optgroup label="Tags">
						{#each tags as t (t)}<option value={`#${t}`}>#{t}</option>{/each}
					</optgroup>
				</select>
				<select aria-label="Condition" value={f.operator} onchange={(e) => setOperator(i, e.currentTarget.value)}>
					{#each operatorsFor(type) as o (o.id)}<option value={o.id}>{o.label}</option>{/each}
				</select>
				{#if needsValue(f.operator)}
					{#if f.operator === 'between'}
						<input aria-label="From" type={type === 'date' ? 'date' : 'number'} step="any" bind:value={filters[i]!.a} />
						<span>and</span>
						<input aria-label="To" type={type === 'date' ? 'date' : 'number'} step="any" bind:value={filters[i]!.b} />
					{:else if f.operator === 'within-last' || f.operator === 'not-within-last'}
						<input aria-label="Days" type="number" min="0" step="1" bind:value={filters[i]!.a} />
						<span>days</span>
					{:else if f.operator === 'before' || f.operator === 'after' || (f.operator === 'eq' && type === 'date')}
						<input aria-label="Date" type="date" bind:value={filters[i]!.a} />
					{:else if f.operator === 'gt' || f.operator === 'lt' || (f.operator === 'eq' && type === 'number')}
						<input aria-label="Number" type="number" step="any" bind:value={filters[i]!.a} />
					{:else if f.operator === 'eq' && type === 'boolean'}
						<select aria-label="Value" bind:value={filters[i]!.a}>
							<option value="true">true</option>
							<option value="false">false</option>
						</select>
					{:else}
						<input
							aria-label={f.operator === 'one-of' ? 'Values, separated by commas' : 'Text'}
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
				<button type="button" class="icon-btn" aria-label="Remove this filter" title="Remove" onclick={() => filters.splice(i, 1)}>
					<Icon name="close" />
				</button>
			</div>
		{/each}
		{#if filters.length < MAX_FILTERS}
			<button type="button" class="link-btn" onclick={addFilter}>+ Add a filter</button>
		{/if}
	</fieldset>

	<fieldset>
		<legend>Scoring rules <span class="hint">The top rule matters most.</span></legend>
		{#each rules as r, i (i)}
			<div class="line">
				<span class="rank">{i + 1}.</span>
				<select aria-label="Property" value={r.field} onchange={(e) => (rules[i] = { ...r, field: e.currentTarget.value })}>
					<option value="" disabled>Choose a property</option>
					{#each propertyKeys as key (key)}<option value={key}>{key}</option>{/each}
				</select>
				<label class="prefer">
					<span>Prefer</span>
					<select bind:value={rules[i]!.direction}>
						{#each SCORING_DIRECTIONS as d (d)}
							<option value={d}>{directionPhrase(r.field, r.field ? fieldType(r.field, fields) : null, d)}</option>
						{/each}
					</select>
				</label>
				<button type="button" class="icon-btn" aria-label="Move up" title="Move up" disabled={i === 0} onclick={() => (rules = moveItem(rules, i, -1))}>
					<span class="arrow up"><Icon name="back" /></span>
				</button>
				<button
					type="button"
					class="icon-btn"
					aria-label="Move down"
					title="Move down"
					disabled={i === rules.length - 1}
					onclick={() => (rules = moveItem(rules, i, 1))}
				>
					<span class="arrow down"><Icon name="back" /></span>
				</button>
				<button type="button" class="icon-btn" aria-label="Remove this rule" title="Remove" onclick={() => rules.splice(i, 1)}>
					<Icon name="close" />
				</button>
			</div>
		{/each}
		{#if rules.length < MAX_RULES}
			<button type="button" class="link-btn" onclick={addRule}>+ Add a rule</button>
		{/if}
	</fieldset>

	{#if problem}<p class="error" role="alert">{problem}</p>{/if}
	<div class="row">
		<button type="submit" class="btn small primary" disabled={busy || name.trim() === ''}>{busy ? 'Saving…' : 'Save'}</button>
		<button type="button" class="btn small" onclick={oncancel}>Cancel</button>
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
		min-height: 2rem;
		max-width: 100%;
		padding: 0.25rem 0.45rem;
		border: 1px solid var(--border-strong);
		border-radius: var(--radius-s);
		background: var(--surface);
		color: var(--text);
		font: inherit;
		font-size: 0.9rem;
	}

	input[type='checkbox'] {
		min-height: 0;
	}

	input[type='number'] {
		width: 7rem;
	}

	.icon-btn {
		border: 0;
		background: none;
		color: var(--text-muted);
		padding: 0.25rem;
		border-radius: var(--radius-s);
		cursor: pointer;
	}

	.icon-btn:disabled {
		opacity: 0.35;
		cursor: default;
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
