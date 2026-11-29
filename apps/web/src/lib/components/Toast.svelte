<script lang="ts">
	/**
	 * A short message with one action, fixed at the bottom of the screen. It is
	 * a status region: a screen reader reads it when it appears. The owner
	 * decides when it closes.
	 */
	interface Props {
		message: string;
		actionLabel: string;
		onaction: () => void;
	}

	let { message, actionLabel, onaction }: Props = $props();
</script>

<div class="toast" role="status" aria-live="polite">
	<span class="message">{message}</span>
	<button type="button" class="action" onclick={onaction}>{actionLabel}</button>
</div>

<style>
	.toast {
		position: fixed;
		z-index: 60;
		left: 50%;
		/* Above the phone's bottom menu bar and the timer tray. */
		bottom: calc(var(--nav-space, 0px) + var(--tray-space, 0px) + 1rem);
		transform: translateX(-50%);
		display: flex;
		align-items: center;
		gap: 0.75rem;
		box-sizing: border-box;
		width: max-content;
		max-width: calc(100vw - 2rem);
		min-height: var(--control-h);
		padding: 0.25rem 0.5rem 0.25rem 1rem;
		border: 1px solid var(--border-strong);
		border-radius: var(--control-radius);
		background: var(--surface);
		color: var(--text);
		box-shadow: var(--shadow-l);
	}

	.message {
		min-width: 0;
		overflow-wrap: anywhere;
		font-weight: 550;
	}

	.action {
		flex: none;
		min-height: var(--control-h-s);
		padding: 0.3rem 0.8rem;
		border: 1px solid var(--border-strong);
		border-radius: var(--control-radius);
		background: var(--accent-soft);
		color: var(--accent);
		font: inherit;
		font-weight: 700;
		cursor: pointer;
	}

	.action:hover {
		text-decoration: underline;
	}

	@media print {
		.toast {
			display: none;
		}
	}
</style>
