<script lang="ts">
	// "Nutrition sources" on /settings (#44): the tables, which are enabled and
	// in which order the estimate tries them (`sources` op), and the files in
	// <data>/nutrition/ that were not loaded.
	import { ListRequestError, postOp } from '#lib/client/grocery-client.ts';
	import { errorText } from '#lib/client/error-text.ts';
	import { currentLanguage, t } from '#lib/i18n/use.svelte.ts';
	import type { NutritionSourcesData } from '#lib/nutrition-types.ts';
	import Icon from './Icon.svelte';

	let { data }: { data: NutritionSourcesData } = $props();

	// Writable derived: follows the load data and takes what each POST answers with.
	let view = $derived<NutritionSourcesData>(data);
	let busy = $state(false);
	let failure = $state<unknown>(null);
	const errorMessage = $derived(
		failure === null ? '' : failure instanceof ListRequestError && failure.status === 0 ? t().nutritionSources.offline : errorText(currentLanguage(), failure)
	);
	const enabled = $derived(view.sources.filter((s) => s.enabled).map((s) => s.id));

	async function save(order: string[]): Promise<void> {
		busy = true;
		failure = null;
		try {
			view = await postOp<NutritionSourcesData>('/api/nutrition', { op: 'sources', order });
		} catch (e) {
			failure = e;
		} finally {
			busy = false;
		}
	}

	function toggle(id: string, on: boolean): void {
		void save(on ? [...enabled, id] : enabled.filter((x) => x !== id));
	}

	function move(id: string, offset: -1 | 1): void {
		const order = [...enabled];
		const i = order.indexOf(id);
		const j = i + offset;
		if (i < 0 || j < 0 || j >= order.length) return;
		[order[i], order[j]] = [order[j]!, order[i]!];
		void save(order);
	}
</script>

{#if errorMessage}<p class="error" role="alert">{errorMessage}</p>{/if}
{#if view.mappingInvalid}<p class="error" role="alert">{t().nutritionSources.mappingInvalid}</p>{/if}

{#if view.sources.length === 0}
	<p class="hint">{t().nutritionSources.none}</p>
{:else}
	<ol class="sources">
		{#each view.sources as s (s.id)}
			{const at = $derived(enabled.indexOf(s.id))}
			<li class={['source', { off: !s.enabled }]}>
				<label class="enable">
					<input type="checkbox" checked={s.enabled} disabled={busy} onchange={(e) => toggle(s.id, e.currentTarget.checked)} />
					<span class="visually-hidden">{t().nutritionSources.enable(s.title)}</span>
				</label>
				<div class="what">
					<strong>{s.title}</strong>
					<span class="meta">{s.version} · {t().nutritionSources.foods(s.foods)} · {s.origin === 'shipped' ? t().nutritionSources.shipped : t().nutritionSources.data}</span>
					<span class="meta id"><code>{s.id}</code></span>
				</div>
				{#if s.enabled}
					<div class="actions">
						<button
							type="button"
							class="icon-btn ghost small"
							aria-label={t().nutritionSources.moveUp(s.title)}
							title={t().common.moveUp}
							disabled={busy || at <= 0}
							onclick={() => move(s.id, -1)}
						>
							<span class="arrow up"><Icon name="back" /></span>
						</button>
						<button
							type="button"
							class="icon-btn ghost small"
							aria-label={t().nutritionSources.moveDown(s.title)}
							title={t().common.moveDown}
							disabled={busy || at === enabled.length - 1}
							onclick={() => move(s.id, 1)}
						>
							<span class="arrow down"><Icon name="back" /></span>
						</button>
					</div>
				{/if}
			</li>
		{/each}
	</ol>
{/if}

{#if view.invalid.length > 0}
	<p class="hint invalid-title">{t().nutritionSources.invalid}</p>
	<ul class="invalid">
		{#each view.invalid as f, i (i)}
			<li><code>{f.file}</code>: {t().nutritionSources.reasons[f.reason]} <code>{f.detail}</code></li>
		{/each}
	</ul>
{/if}

<!-- Fixed markup from the messages, no user value. -->
<p class="hint add">{@html t().nutritionSources.addHtml}</p>

<style>
	.sources {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.5rem;
	}

	.source {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem 0.75rem;
		padding: 0.6rem 0.85rem;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface);
	}

	.source.off .what {
		color: var(--text-muted);
	}

	.enable input {
		width: 1.1rem;
		height: 1.1rem;
		margin: 0;
	}

	.what {
		flex: 1 1 12rem;
		min-width: 0;
		display: flex;
		flex-direction: column;
		overflow-wrap: anywhere;
	}

	.meta {
		color: var(--text-muted);
		font-size: 0.85rem;
	}

	.actions {
		display: flex;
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

	.hint {
		color: var(--text-muted);
		font-size: 0.85rem;
	}

	.invalid-title {
		margin: 1rem 0 0.3rem;
	}

	.invalid {
		margin: 0;
		padding-left: 1.2rem;
		font-size: 0.9rem;
		overflow-wrap: anywhere;
	}

	.add {
		margin-top: 1rem;
		overflow-wrap: anywhere;
	}

	.error {
		margin: 0 0 0.75rem;
		padding: 0.6rem 0.9rem;
		border-radius: var(--radius);
		background: var(--done-soft);
		color: var(--done);
		font-weight: 550;
	}
</style>
