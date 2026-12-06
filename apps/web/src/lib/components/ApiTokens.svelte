<script lang="ts">
	// The API tokens on /settings (#40): create, show once, revoke. The server keeps only
	// a SHA-256 of an `api` token, so the plain token exists in the create answer alone.
	// It stays in component state: never in storage, and a reload drops it.
	import { invalidate } from '$app/navigation';
	import { MAX_TOKEN_NAME, type AccessTokenView, type CreatedToken, type TokenOp } from '#lib/access-token-types.ts';
	import { ListRequestError, postOp } from '#lib/client/grocery-client.ts';
	import { errorText } from '#lib/client/error-text.ts';
	import { t, currentLanguage } from '#lib/i18n/use.svelte.ts';
	import Icon from './Icon.svelte';

	let { tokens }: { tokens: AccessTokenView[] } = $props();

	let name = $state('');
	// Read only by default (#125): a token gets write access only when someone chooses it.
	let canWrite = $state(false);
	let busy = $state(false);
	let errorMessage = $state('');
	let created = $state<string | null>(null);
	let copied = $state(false);
	let hint = $state(false);
	// The device's origin exists only after mount: the server HTML and the first
	// client render both show the path.
	let origin = $state<string | null>(null);
	$effect(() => {
		origin = location.origin;
	});

	let flashTimer: ReturnType<typeof setTimeout> | undefined;
	$effect(() => () => clearTimeout(flashTimer));

	async function run(op: TokenOp): Promise<{ created: CreatedToken | null } | null> {
		errorMessage = '';
		busy = true;
		try {
			const answer = await postOp<{ created: CreatedToken | null }>('/api/tokens', op);
			await invalidate('dishdown:tokens');
			return answer;
		} catch (e) {
			errorMessage = e instanceof ListRequestError && e.status === 0 ? t().share.offline : errorText(currentLanguage(), e);
			return null;
		} finally {
			busy = false;
		}
	}

	async function create(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		const chosen = name.trim() || t().settings.apiNameDefault;
		const answer = await run({ op: 'create', name: chosen, scope: 'api', canWrite });
		if (answer === null) return;
		name = '';
		canWrite = false;
		created = answer.created?.token ?? null;
		copied = false;
		hint = false;
	}

	function done(): void {
		created = null;
		copied = false;
		hint = false;
	}

	function flash(kind: 'copied' | 'hint'): void {
		copied = kind === 'copied';
		hint = kind === 'hint';
		clearTimeout(flashTimer);
		flashTimer = setTimeout(() => {
			copied = false;
			hint = false;
		}, 2500);
	}

	async function copy(): Promise<void> {
		if (created === null) return;
		try {
			if (!navigator.clipboard?.writeText) throw new Error('no clipboard');
			await navigator.clipboard.writeText(created);
			flash('copied');
		} catch {
			// No clipboard (plain HTTP) or refused: select the text for Ctrl+C.
			const input = document.getElementById('api-token-new');
			if (input instanceof HTMLInputElement) {
				input.focus();
				input.select();
			}
			flash('hint');
		}
	}

	// UTC on the server and on the device, so the server HTML and the hydration agree.
	function day(iso: string): string {
		return new Intl.DateTimeFormat(currentLanguage(), { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(iso));
	}
</script>

<div class="api" lang={currentLanguage()}>
	<form class="create" onsubmit={create}>
		<label>
			<span>{t().settings.apiName}</span>
			<input type="text" maxlength={MAX_TOKEN_NAME} placeholder={t().settings.apiNameDefault} bind:value={name} disabled={busy} />
		</label>
		<fieldset class="access" disabled={busy}>
			<legend>{t().settings.apiAccess}</legend>
			<label><input type="radio" name="api-access" value={false} bind:group={canWrite} /> {t().settings.apiRead}</label>
			<label><input type="radio" name="api-access" value={true} bind:group={canWrite} /> {t().settings.apiWrite}</label>
		</fieldset>
		<button type="submit" class="btn primary" disabled={busy}>{t().settings.apiCreate}</button>
	</form>

	{#if errorMessage}<p class="error" role="alert">{errorMessage}</p>{/if}

	{#if created !== null}
		<div class="fresh" role="group" aria-label={t().settings.apiNewTitle}>
			<p class="once">{t().settings.apiShownOnce}</p>
			<div class="row">
				<input
					id="api-token-new"
					class="url"
					type="text"
					readonly
					value={created}
					aria-label={t().settings.apiTokenLabel}
					onfocus={(e) => e.currentTarget.select()}
				/>
				<button type="button" class="btn small" onclick={copy}>
					<Icon name="copy" />
					{copied ? t().share.copied : t().share.copy}
				</button>
				<button type="button" class="btn small" onclick={done}>{t().settings.apiDone}</button>
			</div>
			{#if hint}<p class="hint" role="status">{t().share.copyHint}</p>{/if}
			<dl class="usage">
				<dt>{t().settings.apiUsage}</dt>
				<dd><code>{origin ?? ''}/api/v1</code></dd>
				<dt>{t().settings.apiHeader}</dt>
				<dd><code>Authorization: Bearer {created}</code></dd>
				<dt>{t().settings.apiMcp}</dt>
				<dd><code>{origin ?? ''}/mcp</code></dd>
			</dl>
		</div>
	{/if}

	{#if tokens.length === 0}
		<p class="empty">{t().settings.apiNone}</p>
	{:else}
		<ul class="links">
			{#each tokens as view (view.id)}
				<li class="link">
					<div class="info">
						<p class="name">{view.name}</p>
						<p class="date">
							{view.canWrite ? t().settings.apiWrite : t().settings.apiRead} · {t().settings.apiCreated(day(view.createdAt))}
						</p>
					</div>
					<button
						type="button"
						class="btn small danger"
						disabled={busy}
						aria-label={t().settings.apiRevoke(view.name)}
						onclick={() => run({ op: 'revoke', id: view.id })}
					>
						{t().share.revoke}
					</button>
				</li>
			{/each}
		</ul>
	{/if}
</div>

<style>
	.api {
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

	.access {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.25rem 0.9rem;
		margin: 0;
		padding: 0;
		border: 0;
		font-size: 0.85rem;
	}

	.access legend {
		float: left;
		margin-right: 0.4rem;
		padding: 0;
		font-weight: 600;
	}

	.access label {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
	}

	.fresh {
		display: grid;
		gap: 0.5rem;
		min-width: 0;
		padding: 0.6rem 0.75rem;
		border: 1px solid var(--accent);
		border-radius: var(--radius);
		background: var(--surface);
	}

	.once {
		margin: 0;
		font-weight: 650;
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

	.usage {
		display: grid;
		gap: 0.1rem;
		margin: 0;
		min-width: 0;
		font-size: 0.85rem;
	}

	.usage dt {
		margin-top: 0.3rem;
		color: var(--text-muted);
		font-weight: 600;
	}

	.usage dd {
		margin: 0;
		min-width: 0;
	}

	.usage code {
		font-family: var(--font-mono);
		overflow-wrap: anywhere;
	}

	.hint {
		margin: 0;
		color: var(--accent);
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
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.4rem 0.75rem;
		min-width: 0;
		padding: 0.6rem 0.75rem;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface);
	}

	.info {
		flex: 1 1 10rem;
		min-width: 0;
	}

	.name {
		margin: 0;
		font-weight: 650;
		overflow-wrap: anywhere;
	}

	.date {
		margin: 0.1rem 0 0;
		color: var(--text-muted);
		font-size: 0.85rem;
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
