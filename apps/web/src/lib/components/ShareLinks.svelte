<script lang="ts">
	import { invalidate } from '$app/navigation';
	import {
		DEFAULT_SHARE_EXPIRY,
		SHARE_EXPIRIES,
		SHARE_EXPIRY_LABELS,
		sharePath,
		type ShareExpiry,
		type ShareLinkView,
		type ShareOp
	} from '#lib/share-types.ts';
	import { ListRequestError, postOp } from '#lib/client/grocery-client.ts';
	import { expiryText, shareUrl } from '#lib/client/share-client.ts';
	import Icon from './Icon.svelte';

	/**
	 * `slug` set: the recipe page (a Share button and a dialog with this recipe's
	 * links). `slug` null: `/settings` (the list of every active link).
	 */
	let { links, slug }: { links: ShareLinkView[]; slug: string | null } = $props();

	let dialog: HTMLDialogElement | undefined = $state();
	let expiry = $state<ShareExpiry>(DEFAULT_SHARE_EXPIRY);
	let creating = $state(false);
	let revoking = $state<string | null>(null);
	let errorMessage = $state('');
	let copied = $state<string | null>(null);
	let hint = $state<string | null>(null);

	// The device's origin and clock exist only after mount, so the server HTML
	// and the first client render both show the path and the UTC date.
	let origin = $state<string | null>(null);
	let now = $state<Date | null>(null);

	$effect(() => {
		origin = location.origin;
		now = new Date();
		const timer = setInterval(() => (now = new Date()), 60_000);
		return () => clearInterval(timer);
	});

	let flashTimer: ReturnType<typeof setTimeout> | undefined;
	$effect(() => () => clearTimeout(flashTimer));

	function address(token: string): string {
		return origin === null ? sharePath(token) : shareUrl(origin, token);
	}

	function message(e: unknown): string {
		return e instanceof ListRequestError && e.status === 0
			? 'You are offline. Share links need a connection.'
			: e instanceof Error
				? e.message
				: String(e);
	}

	async function run(op: ShareOp): Promise<boolean> {
		errorMessage = '';
		try {
			await postOp<{ link: ShareLinkView }>('/api/shares', op);
			await invalidate('dishdown:shares');
			return true;
		} catch (e) {
			errorMessage = message(e);
			return false;
		}
	}

	async function create(): Promise<void> {
		if (slug === null) return;
		creating = true;
		await run({ op: 'create', slug, expiry });
		creating = false;
	}

	async function revoke(token: string): Promise<void> {
		revoking = token;
		await run({ op: 'revoke', token });
		revoking = null;
	}

	function flash(token: string, text: 'copied' | 'hint'): void {
		copied = text === 'copied' ? token : null;
		hint = text === 'hint' ? token : null;
		clearTimeout(flashTimer);
		flashTimer = setTimeout(() => {
			copied = null;
			hint = null;
		}, 2500);
	}

	async function copy(token: string): Promise<void> {
		const input = document.getElementById(`share-url-${token}`);
		try {
			if (!navigator.clipboard?.writeText) throw new Error('no clipboard');
			await navigator.clipboard.writeText(shareUrl(location.origin, token));
			flash(token, 'copied');
		} catch {
			// No clipboard (plain HTTP) or refused: select the text for Ctrl+C.
			if (input instanceof HTMLInputElement) {
				input.focus();
				input.select();
			}
			flash(token, 'hint');
		}
	}

	function open(): void {
		errorMessage = '';
		dialog?.showModal();
	}
</script>

{#snippet list()}
	{#if links.length === 0}
		<p class="empty">{slug === null ? 'No active share links.' : 'No active links for this recipe.'}</p>
	{:else}
		<ul class="links">
			{#each links as link (link.token)}
				<li class="link">
					{#if slug === null}
						<p class="recipe">
							{#if link.recipeSlug}
								<a href={`/recipes/${link.recipeSlug}`}>{link.recipeTitle}</a>
							{:else}
								{link.recipeTitle}
								<span class="gone">(no longer in the recipes folder)</span>
							{/if}
						</p>
					{/if}
					<div class="row">
						<input
							id={`share-url-${link.token}`}
							class="url"
							type="text"
							readonly
							value={address(link.token)}
							aria-label="Share link address"
							onfocus={(e) => e.currentTarget.select()}
						/>
						<button type="button" class="btn small" onclick={() => copy(link.token)}>
							<Icon name="copy" />
							{copied === link.token ? 'Copied' : 'Copy'}
						</button>
						<button
							type="button"
							class="btn small danger"
							disabled={revoking === link.token}
							onclick={() => revoke(link.token)}
						>
							Revoke
						</button>
					</div>
					<p class="meta">
						{expiryText(link.expiresAt, now)}
						{#if hint === link.token}<span class="hint" role="status">Press Ctrl+C to copy</span>{/if}
					</p>
				</li>
			{/each}
		</ul>
	{/if}
{/snippet}

<div class="share" lang="en">
	{#if slug !== null}
		<button type="button" class="btn small" onclick={open}>
			<Icon name="link" /> Share
		</button>

		<dialog bind:this={dialog} aria-labelledby="share-title" onclose={() => (errorMessage = '')}>
			<div class="body">
				<header>
					<h2 id="share-title">Share this recipe</h2>
					<p class="sub">
						Anyone with the link can read this recipe, without the cook history, until it expires or you revoke it.
					</p>
				</header>

				<form
					class="create"
					onsubmit={(e) => {
						e.preventDefault();
						void create();
					}}
				>
					<label>
						<span>Link works for</span>
						<select bind:value={expiry} disabled={creating}>
							{#each SHARE_EXPIRIES as value (value)}
								<option {value}>{SHARE_EXPIRY_LABELS[value]}</option>
							{/each}
						</select>
					</label>
					<button type="submit" class="btn primary" disabled={creating}>Create link</button>
				</form>

				{#if errorMessage}<p class="error" role="alert">{errorMessage}</p>{/if}

				{@render list()}

				<footer>
					<button type="button" class="btn" onclick={() => dialog?.close()}>Close</button>
				</footer>
			</div>
		</dialog>
	{:else}
		{#if errorMessage}<p class="error" role="alert">{errorMessage}</p>{/if}
		{@render list()}
	{/if}
</div>

<style>
	.share {
		min-width: 0;
	}

	dialog {
		width: min(36rem, calc(100vw - 2rem));
		max-height: min(42rem, calc(100dvh - 2rem));
		padding: 0;
		border: 1px solid var(--border);
		border-radius: var(--radius-l);
		background: var(--surface);
		color: var(--text);
		box-shadow: var(--shadow-l);
	}

	dialog::backdrop {
		background: rgb(20 12 6 / 0.45);
	}

	.body {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		max-height: inherit;
		padding: 1.1rem 1.25rem;
		overflow-y: auto;
	}

	h2 {
		margin: 0;
		font-size: 1.2rem;
	}

	.sub {
		margin: 0.2rem 0 0;
		color: var(--text-muted);
		font-size: 0.9rem;
	}

	.create {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: 0.5rem 0.75rem;
	}

	.create label {
		display: grid;
		gap: 0.2rem;
		font-size: 0.85rem;
		font-weight: 600;
	}

	select,
	.url {
		min-height: 2.25rem;
		padding: 0.3rem 0.6rem;
		border: 1px solid var(--border-strong);
		border-radius: var(--radius-s);
		background: var(--surface);
		color: var(--text);
		font: inherit;
	}

	.links {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.6rem;
	}

	.link {
		padding: 0.6rem 0.75rem;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface);
	}

	.recipe {
		margin: 0 0 0.4rem;
		font-weight: 650;
		overflow-wrap: anywhere;
	}

	.gone {
		color: var(--text-muted);
		font-size: 0.85rem;
		font-weight: 400;
	}

	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem;
	}

	.url {
		flex: 1 1 10rem;
		min-width: 0;
		font-size: 0.85rem;
		font-family: var(--font-mono);
	}

	.meta {
		margin: 0.4rem 0 0;
		color: var(--text-muted);
		font-size: 0.85rem;
	}

	.hint {
		margin-left: 0.5rem;
		color: var(--accent);
		font-weight: 600;
	}

	.empty {
		margin: 0;
		color: var(--text-muted);
	}

	.danger {
		color: var(--done);
	}

	.error {
		margin: 0;
		padding: 0.5rem 0.75rem;
		border-radius: var(--radius);
		background: var(--done-soft);
		color: var(--done);
	}

	footer {
		display: flex;
		justify-content: flex-end;
		padding-top: 0.75rem;
		border-top: 1px solid var(--border);
	}
</style>
