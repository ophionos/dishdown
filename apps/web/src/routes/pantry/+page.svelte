<script lang="ts">
	import { onMount } from 'svelte';
	import { invalidate } from '$app/navigation';
	import { pantryItemText, type PantryGroup, type PantryItemView, type PantryLineRef } from '@dishdown/core';
	import { ListRequestError, postOp } from '#lib/client/grocery-client.ts';
	import { errorText } from '#lib/client/error-text.ts';
	import { filterPantryGroups, lineKeys, moveTargets, sameLine, setAmountOp } from '#lib/client/pantry-page.ts';
	import {
		QUEUE_STORAGE_KEYS,
		currentQueue,
		exclusive,
		flushQueue,
		readQueue,
		removeSent,
		sendPendingOp,
		sendableOps,
		singleFlight,
		writeQueue,
		type PendingOp
	} from '#lib/client/list-queue.ts';
	import {
		applyPantryQueue,
		enqueuePantryOp,
		isPantryAddEntry,
		isPantryOpEntry,
		isQueuedPantryOp,
		pendingPantryOps,
		removePantryEntry,
		type PantryRow,
		type PantryRowGroup
	} from '#lib/client/pantry-queue.ts';
	import { retryKey, type RetryKey } from '#lib/client/retry-key.ts';
	import { currentLanguage, t } from '#lib/i18n/use.svelte.ts';
	import type { PantryPageData, PantryPageOp } from '#lib/pantry-types.ts';
	import { can } from '#lib/client/role.svelte.ts';
	import Icon from '#lib/components/Icon.svelte';
	import MarkdownEditor from '#lib/components/MarkdownEditor.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	// The last POST's answer, kept with the load data it was made on. The data has no
	// revision, so a new load (a different object) replaces the answer.
	// `$state.raw`: a deep `$state` makes `on` a proxy, which never equals the load data (#233).
	let posted = $state.raw<{ on: PantryPageData; value: PantryPageData } | null>(null);
	const pantry = $derived(posted && posted.on === data.pantry ? posted.value : data.pantry);
	// Added and removed lines that are not on the server yet (#136) load after mount
	// (hydration); the page shows the server's lines with them on top.
	let pending = $state<PendingOp[]>([]);
	const rows = $derived(applyPantryQueue(pantry, pending));
	const queuedCount = $derived(pendingPantryOps(pending).length);
	// False after a request got no answer, until one does.
	let reachable = $state(true);
	let flushing = $state(false);

	let errorMessage = $state('');
	let busy = $state(false);
	let live = $state<'connecting' | 'live' | 'offline'>('connecting');
	let filter = $state('');

	// Forms. Plain `$state`, reset by hand after a change the server took.
	// Each belongs to a line or group of the note, not to a position: the note can change
	// while a form is open (#223). The add fields are by group key.
	let addAmount = $state<Record<string, string>>({});
	let addName = $state<Record<string, string>>({});
	let editing = $state<{ line: PantryLineRef; amount: string } | null>(null);
	let renaming = $state<{ line: PantryLineRef; name: string } | null>(null);
	let newGroup = $state('');

	// The Markdown editor. `mdBase` is the SHA-256 from the moment the editor opened and
	// never follows a reload: another device's change must be a conflict, not overwritten.
	let mdOpen = $state(false);
	let mdBase = $state('');
	let mdText = $state('');
	let mdError = $state('');

	const total = $derived(rows.reduce((n, g) => n + g.items.filter((i) => i.pending !== 'remove').length, 0));
	const filtering = $derived(filter.trim() !== '');
	const shown = $derived(filterPantryGroups(rows, filter));
	// The group with no heading shows only when it has items or is the only group.
	const visible = $derived(
		filtering ? shown : shown.filter((g) => g.heading !== null || g.items.length > 0 || pantry.groups.length <= 1)
	);

	const groupKeys = $derived(lineKeys(pantry.groups.map((g) => g.heading?.text ?? '')));
	const editingRow = $derived(sameLine(rows.flatMap((g) => g.items), editing?.line ?? null));
	const renamingHeading = $derived(sameLine(pantry.groups.flatMap((g) => g.heading ?? []), renaming?.line ?? null));

	function ref(line: PantryLineRef | null): PantryLineRef | null {
		return line ? { index: line.index, text: line.text } : null;
	}

	function titleOf(g: { heading: PantryGroup['heading'] }): string {
		return g.heading?.title ?? t().pantry.noGroup;
	}

	/** The position of a shown group among all groups: the form state and the move targets use it. */
	function position(g: PantryRowGroup): number {
		return pantry.groups.findIndex((x) => x.heading?.index === g.heading?.index);
	}

	function storage(): Storage | null {
		try {
			return localStorage;
		} catch {
			return null;
		}
	}

	/** The queue as stored now: every change starts from it, never from `pending` (#186, `currentQueue`). */
	function queued(): PendingOp[] {
		return currentQueue(storage(), pending);
	}

	function setPending(next: PendingOp[]): void {
		pending = next;
		writeQueue(storage(), next);
	}

	/** Puts an add or a remove in the device's queue (#136). */
	function queueOp(op: PantryPageOp, key?: RetryKey): boolean {
		const next = enqueuePantryOp(queued(), op);
		if (next === null) return false;
		setPending(next);
		key?.settle();
		return true;
	}

	/**
	 * Sends one op. True when the server took it, or (an add or a remove) the
	 * device queued it: with no answer, or with changes already waiting (#136).
	 * `key`: the retry key of an add.
	 */
	async function run(op: PantryPageOp, key?: RetryKey): Promise<boolean> {
		errorMessage = '';
		const queueable = isQueuedPantryOp(op);
		if (queueable && (!reachable || queuedCount > 0)) {
			const ok = queueOp(op, key);
			if (ok) void flush();
			return ok;
		}
		busy = true;
		try {
			const next = await postOp<PantryPageData>('/api/pantry', op);
			key?.settle();
			reachable = true;
			posted = { on: data.pantry, value: next };
			return true;
		} catch (e) {
			if (e instanceof ListRequestError && e.status === 0) {
				// No answer: the server may have applied it. The queue sends it again with the same id.
				reachable = false;
				if (queueable && queueOp(op, key)) return true;
				errorMessage = t().pantry.offlineAction;
			} else if (e instanceof ListRequestError && e.status === 409 && e.code === 'conflict') {
				errorMessage = t().pantry.conflict;
				key?.settle();
				await invalidate('dishdown:list');
			} else {
				key?.settle();
				errorMessage = errorText(currentLanguage(), e);
			}
			return false;
		} finally {
			busy = false;
		}
	}

	// Sends the queue, in order. One flush at a time (also across the layout's and the
	// other pages': `exclusive`). The queue is read from storage when the turn starts.
	const flush = singleFlight(() =>
		exclusive(async () => {
			flushing = true;
			try {
				while (true) {
					const store = storage();
					if (store) pending = readQueue(store);
					const queue = sendableOps(pending, data.features);
					if (queue.length === 0) break;
					const answer: { value: PantryPageData | null } = { value: null };
					const result = await flushQueue(queue, async (op) => {
						if (!isPantryOpEntry(op)) return sendPendingOp(op);
						answer.value = await postOp<PantryPageData>('/api/pantry', op.op);
						return null;
					});
					setPending(removeSent(queued(), result.done));
					if (answer.value) posted = { on: data.pantry, value: answer.value };
					if (result.done.length > 0) void invalidate('dishdown:list');
					const refused = result.refused.filter((p) => isPantryOpEntry(p) || isPantryAddEntry(p)).length;
					if (refused > 0) errorMessage = t().pantry.refusedChanges(refused);
					if (result.offline) {
						reachable = false;
						break;
					}
					reachable = true;
					if (result.done.length === 0) break;
				}
			} finally {
				flushing = false;
			}
		})
	);

	/** A queued add or remove: takes it out of the queue (Remove on an added line, Keep on a removed one). */
	function cancelQueued(id: string): void {
		setPending(removePantryEntry(queued(), id));
	}

	// One request id per add, kept for its retries (#lib/request-id.ts).
	const addKey = retryKey();

	async function addItem(g: PantryGroup, key: string, event: SubmitEvent): Promise<void> {
		event.preventDefault();
		const name = (addName[key] ?? '').trim();
		if (!name) return;
		const group = ref(g.heading);
		const item = pantryItemText(addAmount[key] ?? '', name);
		const requestId = addKey.idFor(JSON.stringify(['add', group, item]));
		const ok = await run({ op: 'add', group, item, requestId }, addKey);
		if (ok) {
			addAmount[key] = '';
			addName[key] = '';
		}
	}

	function startEdit(item: PantryItemView): void {
		editing = { line: { index: item.index, text: item.text }, amount: item.amount ?? '' };
	}

	async function saveAmount(item: PantryItemView, event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (!editing) return;
		if (await run(setAmountOp(item, editing.amount))) editing = null;
	}

	async function moveItem(item: PantryItemView, value: string, select: HTMLSelectElement): Promise<void> {
		select.value = '';
		const to = value === '' ? undefined : pantry.groups[Number(value)];
		if (!to) return;
		await run({ op: 'move', line: { index: item.index, text: item.text }, group: ref(to.heading) });
	}

	function startRename(g: PantryGroup): void {
		if (g.heading) renaming = { line: { index: g.heading.index, text: g.heading.text }, name: g.heading.title };
	}

	async function saveRename(g: PantryGroup, event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (!g.heading || !renaming || !renaming.name.trim()) return;
		const name = renaming.name.trim();
		const at = position(g);
		const before = groupKeys[at] ?? '';
		// The group gets a new key: keep what is typed in its add fields.
		const heading = `${/^#+/.exec(g.heading.text)?.[0] ?? ''} ${name}`;
		const after = lineKeys(pantry.groups.map((x, i) => (i === at ? heading : (x.heading?.text ?? ''))))[at] ?? '';
		if (!(await run({ op: 'renameGroup', group: ref(g.heading)!, name }))) return;
		renaming = null;
		if (after === before) return;
		addAmount[after] = addAmount[before] ?? '';
		addName[after] = addName[before] ?? '';
		delete addAmount[before];
		delete addName[before];
	}

	async function addGroup(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		const name = newGroup.trim();
		if (!name) return;
		if (await run({ op: 'addGroup', name })) newGroup = '';
	}

	function openMarkdown(): void {
		mdBase = pantry.sha256;
		mdText = pantry.text;
		mdError = '';
		mdOpen = true;
	}

	async function saveMarkdown(): Promise<void> {
		mdError = '';
		busy = true;
		try {
			const next = await postOp<PantryPageData>('/api/pantry', { op: 'markdown', base: mdBase, text: mdText });
			posted = { on: data.pantry, value: next };
			mdOpen = false;
		} catch (e) {
			if (e instanceof ListRequestError && e.status === 0) mdError = t().pantry.offlineAction;
			else if (e instanceof ListRequestError && e.status === 409 && e.code === 'conflict') {
				// The editor stays open with the user's text; the rest of the page can reload.
				mdError = t().pantry.markdownConflict;
				await invalidate('dishdown:list');
			} else mdError = errorText(currentLanguage(), e);
		} finally {
			busy = false;
		}
	}

	onMount(() => {
		pending = readQueue(storage());
		void flush();

		// Another tab changed the queue.
		const onStorage = (event: StorageEvent) => {
			if (event.key !== null && QUEUE_STORAGE_KEYS.includes(event.key)) pending = readQueue(storage());
		};
		const onOnline = () => void flush();
		const onOffline = () => (reachable = false);
		window.addEventListener('storage', onStorage);
		window.addEventListener('online', onOnline);
		window.addEventListener('offline', onOffline);

		// Live updates from other devices (SSE), as on the list page: reload only when the
		// revision differs from the loaded one (#172), also on the `hello` after a reconnect.
		const source = new EventSource('/api/list/events');
		const onRevision = async (event: MessageEvent<string>) => {
			live = 'live';
			reachable = true;
			await flush();
			try {
				const { revision } = JSON.parse(event.data) as { revision: number };
				if (revision !== data.revision) void invalidate('dishdown:list');
			} catch {
				void invalidate('dishdown:list');
			}
		};
		source.addEventListener('hello', onRevision);
		source.addEventListener('change', onRevision);
		source.onerror = () => {
			live = 'offline';
		};
		return () => {
			source.close();
			window.removeEventListener('storage', onStorage);
			window.removeEventListener('online', onOnline);
			window.removeEventListener('offline', onOffline);
		};
	});
</script>

<svelte:head>
	<title>{t().pantry.pageTitle} · Dishdown: Redom Kitchen</title>
</svelte:head>

<div class="page">
	<header class="head">
		<div>
			<h1>{t().pantry.pageTitle}</h1>
			<p class="summary" aria-live="polite">
				{t().pantry.summary(total)}
				<span class="live" data-state={live}>
					{live === 'live' ? t().pantry.live : live === 'connecting' ? t().pantry.connecting : t().pantry.offline}
				</span>
			</p>
		</div>
		{#if can.change}
		<div class="head-actions">
			<button type="button" class="btn" aria-pressed={mdOpen} onclick={() => (mdOpen ? (mdOpen = false) : openMarkdown())}>
				<Icon name="pencil" />
				{mdOpen ? t().pantry.closeMarkdown : t().pantry.editMarkdown}
			</button>
		</div>
		{/if}
	</header>

	{#if errorMessage}
		<p class="error" role="alert">{errorMessage}</p>
	{/if}

	{#if mdOpen && can.change}
		<section class="markdown">
			{#if mdError}
				<p class="error" role="alert">{mdError}</p>
			{/if}
			<MarkdownEditor bind:value={mdText} label={t().pantry.markdownLabel} />
			<div class="row">
				<button type="button" class="btn primary" disabled={busy} onclick={saveMarkdown}>{t().pantry.saveMarkdown}</button>
				<button type="button" class="btn" onclick={() => (mdOpen = false)}>{t().pantry.cancel}</button>
			</div>
		</section>
	{:else}
		{#if !pantry.exists}
			<div class="empty">
				<Icon name="jar" />
				<p>{t().pantry.empty}</p>
			</div>
		{/if}

		{#if total > 0}
			<input type="search" class="filter" aria-label={t().pantry.search} placeholder={t().pantry.search} bind:value={filter} />
		{/if}

		{#each visible as g (groupKeys[position(g)])}
			{const gi = $derived(position(g))}
			{const key = $derived(groupKeys[gi] ?? '')}
			{const itemKeys = $derived(lineKeys(g.items.map((i) => i.text)))}
			<section class="group" aria-label={titleOf(g)}>
				<div class="group-head">
					{#if g.heading && renaming && renamingHeading?.index === g.heading.index}
						<form class="row" onsubmit={(e) => saveRename(g, e)}>
							<input class="small" aria-label={t().pantry.groupName} bind:value={renaming.name} />
							<button type="submit" class="btn small primary" disabled={busy}>{t().pantry.save}</button>
							<button type="button" class="btn small" onclick={() => (renaming = null)}>{t().pantry.cancel}</button>
						</form>
					{:else}
						<h2>{titleOf(g)}</h2>
						{#if g.heading && !filtering && can.change}
							<button type="button" class="icon-btn small" aria-label={t().pantry.renameGroup(g.heading.title)} onclick={() => startRename(g)}>
								<Icon name="pencil" />
							</button>
						{/if}
					{/if}
				</div>

				<ul class="items">
					{#each g.items as item, ii (itemKeys[ii])}
						<li class={['item', { queued: item.pending !== undefined, removing: item.pending === 'remove' }]}>
							{#if item.pending}
								<span class="amount-text">{item.amount ?? ''}</span>
								<span class="name">{item.name}</span>
								<span class="badge">{item.pending === 'remove' ? t().pantry.removeWaiting : t().pantry.waitingToSend}</span>
								<span class="actions">
									<button
										type="button"
										class="btn small"
										disabled={flushing}
										aria-label={item.pending === 'remove' ? t().pantry.cancelRemove(item.name) : t().pantry.cancelAdd(item.name)}
										onclick={() => cancelQueued(item.queueId!)}
									>
										{item.pending === 'remove' ? t().pantry.keep : t().pantry.cancel}
									</button>
								</span>
							{:else if editing && editingRow?.index === item.index}
								<form class="row" onsubmit={(e) => saveAmount(item, e)}>
									<span class="name">{item.name}</span>
									<input class="small amount" aria-label={t().pantry.amountOf(item.name)} placeholder={t().pantry.amountHint} bind:value={editing.amount} />
									<button type="submit" class="btn small primary" disabled={busy}>{t().pantry.save}</button>
									<button type="button" class="btn small" onclick={() => (editing = null)}>{t().pantry.cancel}</button>
								</form>
							{:else}
								<span class="amount-text">{item.amount ?? ''}</span>
								<span class="name">{item.name}</span>
								{#if can.change}
								<span class="actions">
									<button type="button" class="icon-btn small" aria-label={t().pantry.editAmount(item.name)} onclick={() => startEdit(item)}>
										<Icon name="pencil" />
									</button>
									{#if pantry.groups.length > 1}
										<select
											class="small"
											aria-label={t().pantry.moveTo(item.name)}
											onchange={(e) => moveItem(item, e.currentTarget.value, e.currentTarget)}
										>
											<option value="">{t().pantry.moveOption}</option>
											{#each moveTargets(pantry.groups, gi) as target}
												<option value={String(pantry.groups.indexOf(target))}>{titleOf(target)}</option>
											{/each}
										</select>
									{/if}
									<button
										type="button"
										class="icon-btn small"
										aria-label={t().pantry.remove(item.name)}
										disabled={busy}
										onclick={() => run({ op: 'remove', line: { index: item.index, text: item.text } })}
									>
										<Icon name="trash" />
									</button>
								</span>
								{/if}
							{/if}
						</li>
					{/each}
				</ul>

				{#if !filtering && can.change}
					<form class="row add" onsubmit={(e) => addItem(g, key, e)} aria-label={t().pantry.addTo(titleOf(g))}>
						<input class="small amount" aria-label={t().pantry.amount} placeholder={t().pantry.amount} bind:value={addAmount[key]} />
						<input class="small grow" aria-label={t().pantry.name} placeholder={t().pantry.name} bind:value={addName[key]} />
						<button type="submit" class="btn small" disabled={busy || !(addName[key] ?? '').trim()}>
							<Icon name="plus" />
							{t().pantry.add}
						</button>
					</form>
				{/if}
			</section>
		{/each}

		{#if filtering && visible.length === 0}
			<p class="none">{t().pantry.noMatches}</p>
		{/if}

		{#if can.change}
		<form class="row new-group" onsubmit={addGroup}>
			<input class="small grow" aria-label={t().pantry.newGroup} placeholder={t().pantry.newGroup} bind:value={newGroup} />
			<button type="submit" class="btn small" disabled={busy || !newGroup.trim()}>
				<Icon name="plus" />
				{t().pantry.addGroup}
			</button>
		</form>
		{/if}
	{/if}
</div>

<style>
	.page {
		max-width: 44rem;
		margin: 0 auto;
		padding: 1.5rem var(--gutter) 2rem;
	}

	.head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 1rem;
		margin-bottom: 1rem;
	}

	h1 {
		margin: 0;
		font-size: clamp(1.6rem, 4vw, 2.1rem);
		letter-spacing: -0.02em;
	}

	.summary {
		margin: 0.25rem 0 0;
		color: var(--text-muted);
	}

	.live {
		display: inline-block;
		margin-left: 0.4rem;
		padding: 0.05rem 0.5rem;
		border-radius: 999px;
		font-size: 0.75rem;
		font-weight: 600;
		background: var(--surface-2);
		color: var(--text-muted);
	}

	.live[data-state='live'] {
		background: var(--herb-soft);
		color: var(--herb);
	}

	.live[data-state='offline'] {
		background: var(--warn-soft);
		color: var(--warn);
	}

	.error {
		margin: 0 0 0.75rem;
		padding: 0.6rem 0.9rem;
		border-radius: var(--radius);
		background: var(--done-soft);
		color: var(--done);
		font-weight: 550;
	}

	.filter {
		width: 100%;
		margin-bottom: 1rem;
	}

	.group {
		margin-bottom: 1.5rem;
	}

	.group-head {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		border-bottom: 1px solid var(--border);
		padding-bottom: 0.25rem;
	}

	.group-head :global(form) {
		flex: 1;
		padding-bottom: 0.25rem;
	}

	h2 {
		margin: 0;
		font-size: 1.1rem;
	}

	.items {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.item {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		padding: 0.35rem 0;
		border-bottom: 1px solid var(--border);
	}

	.item .row {
		flex: 1;
	}

	.amount-text {
		min-width: 4.5rem;
		color: var(--text-muted);
		font-variant-numeric: tabular-nums;
	}

	.name {
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
	}

	/* Lines not sent yet (#136). Text, not only colour, so it also reads in eInk. */
	.item.queued {
		border-bottom-style: dashed;
	}

	.item.removing .name {
		text-decoration: line-through;
	}

	.badge {
		padding: 0.05rem 0.5rem;
		border-radius: 999px;
		font-size: 0.75rem;
		font-weight: 600;
		background: var(--warn-soft);
		color: var(--warn);
		white-space: nowrap;
	}

	.actions {
		display: flex;
		align-items: center;
		gap: 0.35rem;
	}

	.actions select {
		max-width: 9rem;
	}

	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
	}

	.row .name {
		flex: 1 1 6rem;
	}

	.add,
	.new-group {
		margin-top: 0.6rem;
	}

	.new-group {
		margin-top: 1.5rem;
	}

	.amount {
		width: 7rem;
	}

	.grow {
		flex: 1 1 8rem;
		min-width: 0;
	}

	.markdown {
		display: grid;
		gap: 0.75rem;
	}

	.none {
		color: var(--text-muted);
	}

	.empty {
		display: grid;
		justify-items: center;
		gap: 0.75rem;
		margin: 1rem 0 1.5rem;
		padding: 2rem 1rem;
		text-align: center;
		color: var(--text-muted);
		border: 1px dashed var(--border-strong);
		border-radius: var(--radius-l);
	}

	.empty :global(svg) {
		width: 2.5rem;
		height: 2.5rem;
		color: var(--accent);
	}

	.empty p {
		margin: 0;
		max-width: 26rem;
	}

	@media (max-width: 30rem) {
		.item {
			flex-wrap: wrap;
		}

		.actions {
			margin-left: auto;
		}
	}
</style>
