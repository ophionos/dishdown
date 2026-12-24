<script lang="ts">
	import { formatPlanDate } from '@dishdown/core';
	import type { PendingPlanOp } from '#lib/client/plan-queue.ts';
	import { entryTitle } from '#lib/client/plan-view.ts';
	import type { PlanData } from '#lib/plan-types.ts';
	import { currentLanguage, t } from '#lib/i18n/use.svelte.ts';

	/**
	 * Plan changes made without a connection (#136), listed until the server
	 * has them. A meal's own row carries a "Waiting to send" mark too; this
	 * list also holds the changes that leave no mark (times, a removal, a
	 * copied week), and each one can be taken out of the queue.
	 */
	let {
		ops,
		base,
		plan,
		ids,
		sending,
		oncancel
	}: {
		ops: PendingPlanOp[];
		/** The plan as the server sent it: a removed meal is still there. */
		base: PlanData;
		/** The plan with the queue applied: a meal added offline is there. */
		plan: PlanData;
		/** The numbers of the meals added offline, by request id (`pendingMealIds`). */
		ids: Map<string, number>;
		/** True while the queue is being sent: a cancel could come too late, so it is off. */
		sending: boolean;
		oncancel: (id: string) => void;
	} = $props();

	const lang = $derived(currentLanguage());

	function titleOf(id: number): string {
		for (const p of [base, plan]) {
			for (const e of [...p.days.flatMap((d) => d.entries), ...p.queue]) if (e.id === id) return entryTitle(e);
		}
		return '';
	}

	function typeName(id: number | null): string {
		return base.mealTypes.find((m) => m.id === id)?.name ?? '';
	}

	function describe(p: PendingPlanOp): string {
		const op = p.op;
		switch (op.op) {
			case 'addEntry': {
				const title = titleOf(ids.get(p.id) ?? 0);
				const where = op.date === null ? t().plan.queue : [formatPlanDate(op.date, lang), typeName(op.mealTypeId)].filter(Boolean).join(', ');
				return t().plan.queuedAdd(title, where);
			}
			case 'moveEntry':
				return t().plan.queuedMove(titleOf(op.id));
			case 'setScale':
				return t().plan.queuedScale(titleOf(op.id));
			case 'removeEntry':
				return t().plan.queuedRemove(titleOf(op.id));
			case 'setRedom':
				return t().plan.queuedRedom(titleOf(op.id));
			case 'setWindow':
				return t().plan.queuedWindow(typeName(op.mealTypeId), formatPlanDate(op.date, lang));
			case 'setWindows':
				return t().plan.queuedWindows(typeName(op.mealTypeId), op.dates.length);
			case 'copyWeek':
				return t().plan.queuedCopyWeek(formatPlanDate(op.from, lang), formatPlanDate(op.to, lang));
		}
	}
</script>

<section class="group" aria-labelledby="plan-queued-title">
	<h2 id="plan-queued-title">{t().plan.notSentYet}</h2>
	<p class="help">{t().plan.notSentYetHelp}</p>
	<ul>
		{#each ops as p (p.id)}
			{const text = $derived(describe(p))}
			<li>
				<span class="text">
					<span class="name">{text}</span>
					<span class="badge">{t().list.waitingToSend}</span>
				</span>
				<button type="button" class="link-btn" disabled={sending} aria-label={t().plan.cancelQueued(text)} onclick={() => oncancel(p.id)}>
					{t().list.remove}
				</button>
			</li>
		{/each}
	</ul>
</section>

<style>
	.group {
		margin-top: 1rem;
		border: 1px dashed var(--border-strong);
		border-radius: var(--radius-l);
		background: var(--surface);
		overflow: hidden;
	}

	h2 {
		margin: 0;
		padding: 0.7rem 1rem 0.2rem;
		font-size: 0.8rem;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--text-muted);
		background: var(--surface-2);
	}

	.help {
		margin: 0;
		padding: 0 1rem 0.5rem;
		font-size: 0.85rem;
		color: var(--text-muted);
		background: var(--surface-2);
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		padding: 0.6rem 0.5rem 0.6rem 1rem;
		border-top: 1px solid var(--border);
	}

	.text {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.1rem 0.6rem;
		min-width: 0;
	}

	.name {
		font-weight: 600;
		overflow-wrap: anywhere;
	}

	/* Text, not only colour, so it also reads in eInk. */
	.badge {
		padding: 0.05rem 0.5rem;
		border-radius: 999px;
		font-size: 0.75rem;
		font-weight: 600;
		background: var(--warn-soft);
		color: var(--warn);
		white-space: nowrap;
	}

	.link-btn {
		border: 0;
		background: none;
		color: var(--accent);
		font-size: 0.875rem;
		font-weight: 600;
		padding: 0.25rem;
		cursor: pointer;
		border-radius: var(--radius-s);
	}

	.link-btn:hover:not(:disabled) {
		text-decoration: underline;
	}

	.link-btn:disabled {
		color: var(--text-muted);
		cursor: default;
	}
</style>
