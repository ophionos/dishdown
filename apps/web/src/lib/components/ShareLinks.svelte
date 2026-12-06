<script lang="ts">
	import { invalidate } from '$app/navigation';
	import {
		DEFAULT_SHARE_EXPIRY,
		SHARE_EXPIRIES,
		sharePath,
		MAX_SHARE_LABEL,
		type ShareExpiry,
		type ShareKind,
		type ShareLinkView,
		type ShareOp
	} from '#lib/share-types.ts';
	import { ListRequestError, postOp } from '#lib/client/grocery-client.ts';
	import { errorText } from '#lib/client/error-text.ts';
	import { expiryText, shareUrl } from '#lib/client/share-client.ts';
	import { t, currentLanguage } from '#lib/i18n/use.svelte.ts';
	import Icon from './Icon.svelte';

	/**
	 * `slug` set: the recipe page (a Share button and a dialog with this recipe's
	 * links). `kind` 'list' or 'plan' (#140): the list page or the plan page, a
	 * dialog with the links of that kind (`shops`: the list's shops). `slug` null
	 * and no `kind`: `/settings` (the list of every active link).
	 */
	let {
		links,
		slug = null,
		kind = null,
		shops = []
	}: { links: ShareLinkView[]; slug?: string | null; kind?: Exclude<ShareKind, 'recipe'> | null; shops?: string[] } = $props();

	const dialogKind = $derived<ShareKind | null>(kind ?? (slug !== null ? 'recipe' : null));
	let shop = $state('');
	let label = $state('');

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
	// The phone's share sheet (Web Share API), known only after mount. Most
	// desktop browsers have none; there the button stays hidden.
	let canShare = $state(false);

	$effect(() => {
		origin = location.origin;
		canShare = typeof navigator.share === 'function';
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
		return e instanceof ListRequestError && e.status === 0 ? t().share.offline : errorText(currentLanguage(), e);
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
		if (dialogKind === null) return;
		creating = true;
		const name = label.trim() === '' ? null : label.trim();
		if (dialogKind === 'recipe') {
			if (slug !== null) await run({ op: 'create', kind: 'recipe', slug, expiry, label: null });
		} else if (dialogKind === 'list') {
			if (await run({ op: 'create', kind: 'list', shop: shop === '' ? null : shop, expiry, label: name })) label = '';
		} else if (await run({ op: 'create', kind: 'plan', expiry, label: name })) label = '';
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

	async function shareVia(link: ShareLinkView): Promise<void> {
		try {
			await navigator.share({ title: link.recipeTitle ?? link.label ?? (link.kind === 'plan' ? t().share.linkPlan : t().share.linkList), url: shareUrl(location.origin, link.token) });
		} catch {
			// The reader closed the sheet (AbortError), or the browser refused: nothing to show.
		}
	}

	function open(): void {
		errorMessage = '';
		dialog?.showModal();
	}
</script>

{#snippet list()}
	{#if links.length === 0}
		<p class="empty">
			{dialogKind === null
				? t().share.noLinksAll
				: dialogKind === 'list'
					? t().share.noLinksList
					: dialogKind === 'plan'
						? t().share.noLinksPlan
						: t().share.noLinksRecipe}
		</p>
	{:else}
		<ul class="links">
			{#each links as link (link.token)}
				<li class="link">
					{#if dialogKind === null}
						<p class="recipe">
							{#if link.kind === 'list'}
								{link.shop === null ? t().share.linkList : t().share.linkListShop(link.shop)}
							{:else if link.kind === 'plan'}
								{t().share.linkPlan}
							{:else if link.recipeSlug}
								<a href={`/recipes/${link.recipeSlug}`}>{link.recipeTitle}</a>
							{:else}
								{link.recipeTitle}
								<span class="gone">{t().share.gone}</span>
							{/if}
							{#if link.label}<span class="gone">{t().share.linkLabel(link.label)}</span>{/if}
						</p>
					{:else if link.label || (link.kind === 'list' && link.shop !== null)}
						<p class="recipe">
							{#if link.kind === 'list' && link.shop !== null}{t().share.linkListShop(link.shop)}{/if}
							{#if link.label}<span class="gone">{t().share.linkLabel(link.label)}</span>{/if}
						</p>
					{/if}
					<div class="row">
						<input
							id={`share-url-${link.token}`}
							class="url"
							type="text"
							readonly
							value={address(link.token)}
							aria-label={t().share.address}
							onfocus={(e) => e.currentTarget.select()}
						/>
						{#if canShare}
							<button type="button" class="btn small" onclick={() => shareVia(link)}>
								<Icon name="share" />
								{t().share.shareVia}
							</button>
						{/if}
						<button type="button" class="btn small" onclick={() => copy(link.token)}>
							<Icon name="copy" />
							{copied === link.token ? t().share.copied : t().share.copy}
						</button>
						<button
							type="button"
							class="btn small danger"
							disabled={revoking === link.token}
							onclick={() => revoke(link.token)}
						>
							{t().share.revoke}
						</button>
					</div>
					<p class="meta">
						{expiryText(link.expiresAt, now, currentLanguage())}
						{#if hint === link.token}<span class="hint" role="status">{t().share.copyHint}</span>{/if}
					</p>
				</li>
			{/each}
		</ul>
	{/if}
{/snippet}

<div class="share" lang={currentLanguage()}>
	{#if dialogKind !== null}
		<button type="button" class="btn small" onclick={open}>
			<Icon name="link" /> {t().share.share}
		</button>

		<dialog bind:this={dialog} aria-labelledby="share-title" onclose={() => (errorMessage = '')}>
			<div class="body">
				<header>
					<h2 id="share-title">
						{dialogKind === 'list' ? t().share.listTitle : dialogKind === 'plan' ? t().share.planTitle : t().share.title}
					</h2>
					<p class="sub">
						{dialogKind === 'list' ? t().share.listIntro : dialogKind === 'plan' ? t().share.planIntro : t().share.intro}
					</p>
				</header>

				<form
					class="create"
					onsubmit={(e) => {
						e.preventDefault();
						void create();
					}}
				>
					{#if dialogKind === 'list' && shops.length > 0}
						<label>
							<span>{t().share.shopField}</span>
							<select bind:value={shop} disabled={creating}>
								<option value="">{t().share.allShops}</option>
								{#each shops as s (s)}
									<option value={s}>{s}</option>
								{/each}
							</select>
						</label>
					{/if}
					{#if dialogKind !== 'recipe'}
						<label>
							<span>{t().share.labelField}</span>
							<input type="text" bind:value={label} maxlength={MAX_SHARE_LABEL} disabled={creating} aria-describedby="share-label-help" />
							<small id="share-label-help" class="help">{t().share.labelHelp}</small>
						</label>
					{/if}
					<label>
						<span>{t().share.linkWorksFor}</span>
						<select bind:value={expiry} disabled={creating}>
							{#each SHARE_EXPIRIES as value (value)}
								<option {value}>{t().share.expiryChoices[value]}</option>
							{/each}
						</select>
					</label>
					<button type="submit" class="btn primary" disabled={creating}>{t().share.createLink}</button>
				</form>

				{#if errorMessage}<p class="error" role="alert">{errorMessage}</p>{/if}

				{@render list()}

				<footer>
					<button type="button" class="btn" onclick={() => dialog?.close()}>{t().share.close}</button>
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

	.help {
		color: var(--text-muted);
		font-weight: 400;
	}

	select,
	.create input,
	.url {
		min-height: var(--control-h-s);
		padding-top: 0.3rem;
		padding-bottom: 0.3rem;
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
