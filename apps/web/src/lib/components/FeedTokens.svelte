<script lang="ts">
	// The calendar feed addresses on /settings (#34): create, copy, subscribe
	// (webcal://), revoke. A revoke deletes the token, so the address stops at once.
	import { invalidate } from '$app/navigation';
	import { feedPath, MAX_TOKEN_NAME, type AccessTokenView, type TokenOp } from '#lib/access-token-types.ts';
	import { ListRequestError, postOp } from '#lib/client/grocery-client.ts';
	import { errorText } from '#lib/client/error-text.ts';
	import { t, currentLanguage } from '#lib/i18n/use.svelte.ts';
	import Icon from './Icon.svelte';

	let { tokens }: { tokens: AccessTokenView[] } = $props();

	let name = $state('');
	let busy = $state(false);
	let errorMessage = $state('');
	let copied = $state<number | null>(null);
	let hint = $state<number | null>(null);
	// The device's origin exists only after mount: the server HTML and the first
	// client render both show the path.
	let origin = $state<string | null>(null);
	$effect(() => {
		origin = location.origin;
	});

	let flashTimer: ReturnType<typeof setTimeout> | undefined;
	$effect(() => () => clearTimeout(flashTimer));

	function address(token: string): string {
		return (origin ?? '') + feedPath(token);
	}

	function webcal(token: string): string {
		return address(token).replace(/^https?:/, 'webcal:');
	}

	async function run(op: TokenOp): Promise<boolean> {
		errorMessage = '';
		busy = true;
		try {
			await postOp('/api/tokens', op);
			await invalidate('dishdown:tokens');
			return true;
		} catch (e) {
			errorMessage = e instanceof ListRequestError && e.status === 0 ? t().share.offline : errorText(currentLanguage(), e);
			return false;
		} finally {
			busy = false;
		}
	}

	async function create(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		const chosen = name.trim() || t().settings.feedNameDefault;
		if (await run({ op: 'create', name: chosen, scope: 'plan:feed' })) name = '';
	}

	function flash(id: number, kind: 'copied' | 'hint'): void {
		copied = kind === 'copied' ? id : null;
		hint = kind === 'hint' ? id : null;
		clearTimeout(flashTimer);
		flashTimer = setTimeout(() => {
			copied = null;
			hint = null;
		}, 2500);
	}

	async function copy(view: AccessTokenView): Promise<void> {
		if (view.token === null) return;
		try {
			if (!navigator.clipboard?.writeText) throw new Error('no clipboard');
			await navigator.clipboard.writeText(location.origin + feedPath(view.token));
			flash(view.id, 'copied');
		} catch {
			// No clipboard (plain HTTP) or refused: select the text for Ctrl+C.
			const input = document.getElementById(`feed-url-${view.id}`);
			if (input instanceof HTMLInputElement) {
				input.focus();
				input.select();
			}
			flash(view.id, 'hint');
		}
	}
</script>

<div class="feed" lang={currentLanguage()}>
	<form class="create" onsubmit={create}>
		<label>
			<span>{t().settings.feedName}</span>
			<input type="text" maxlength={MAX_TOKEN_NAME} placeholder={t().settings.feedNameDefault} bind:value={name} disabled={busy} />
		</label>
		<button type="submit" class="btn primary" disabled={busy}>{t().settings.feedCreate}</button>
	</form>

	{#if errorMessage}<p class="error" role="alert">{errorMessage}</p>{/if}

	{#if tokens.length === 0}
		<p class="empty">{t().settings.feedNone}</p>
	{:else}
		<ul class="links">
			{#each tokens as view (view.id)}
				{#if view.token !== null}
					<li class="link">
						<p class="name">{view.name}</p>
						<div class="row">
							<input
								id={`feed-url-${view.id}`}
								class="url"
								type="text"
								readonly
								value={address(view.token)}
								aria-label={t().settings.feedAddress(view.name)}
								onfocus={(e) => e.currentTarget.select()}
							/>
							<a class="btn small" href={webcal(view.token)}>
								<Icon name="calendar" />
								{t().settings.feedSubscribe}
							</a>
							<button type="button" class="btn small" onclick={() => copy(view)}>
								<Icon name="copy" />
								{copied === view.id ? t().share.copied : t().share.copy}
							</button>
							<button
								type="button"
								class="btn small danger"
								disabled={busy}
								aria-label={t().settings.feedRevoke(view.name)}
								onclick={() => run({ op: 'revoke', id: view.id })}
							>
								{t().share.revoke}
							</button>
						</div>
						{#if hint === view.id}<p class="hint" role="status">{t().share.copyHint}</p>{/if}
					</li>
				{/if}
			{/each}
		</ul>
	{/if}
</div>

<style>
	.feed {
		display: grid;
		gap: 0.75rem;
		min-width: 0;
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
		flex: 1 1 14rem;
		font-size: 0.85rem;
		font-weight: 600;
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

	.name {
		margin: 0 0 0.4rem;
		font-weight: 650;
		overflow-wrap: anywhere;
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
		min-height: var(--control-h-s);
		padding-top: 0.3rem;
		padding-bottom: 0.3rem;
		font-size: 0.85rem;
		font-family: var(--font-mono);
	}

	.hint {
		margin: 0.4rem 0 0;
		color: var(--accent);
		font-size: 0.85rem;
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
</style>
