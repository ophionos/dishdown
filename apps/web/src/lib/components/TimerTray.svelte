<script lang="ts">
	import { formatTime } from '@dishdown/core';
	import { timerStore } from '#lib/client/timers.svelte.ts';
	import { progress, remainingSeconds, type TimerRecord } from '#lib/client/timer-math.ts';
	import { t as text } from '#lib/i18n/use.svelte.ts';
	import Icon from './Icon.svelte';

	/** The tray's last state on this device, so it does not open again on every page. */
	const COLLAPSED_KEY = 'dishdown.timers.collapsed.v1';

	let collapsed = $state(false);
	let trayHeight = $state(0);

	// Loaded after mount: storage read during render breaks hydration.
	$effect(() => {
		try {
			collapsed = localStorage.getItem(COLLAPSED_KEY) === '1';
		} catch {
			// Storage blocked: the tray opens expanded.
		}
	});

	function toggle(): void {
		collapsed = !collapsed;
		try {
			localStorage.setItem(COLLAPSED_KEY, collapsed ? '1' : '0');
		} catch {
			// Not saved; the state still holds for this page.
		}
	}

	const timers = $derived(timerStore.timers);
	const doneCount = $derived(timers.filter((t) => t.status === 'done').length);
	/** The running timer that ends first, for the collapsed summary. */
	const next = $derived(
		timers
			.filter((t) => t.status === 'running')
			.sort((a, b) => (a.endsAt ?? 0) - (b.endsAt ?? 0))[0] ?? null
	);

	// Pages pad their bottom by the tray's height, so the tray never covers content.
	$effect(() => {
		const space = timers.length > 0 ? `${Math.ceil(trayHeight) + 16}px` : '0px';
		document.documentElement.style.setProperty('--tray-space', space);
		return () => document.documentElement.style.setProperty('--tray-space', '0px');
	});

	function seconds(t: TimerRecord): number {
		return remainingSeconds(t, timerStore.now);
	}

	function statusText(t: TimerRecord): string {
		if (t.status === 'done') return text().timers.done;
		if (t.status === 'paused') return text().timers.paused;
		return text().timers.running;
	}
</script>

<!-- Live regions exist before any timer, so screen readers announce changes. -->
<div class="visually-hidden" role="status" aria-live="polite">{timerStore.lastStarted ? text().timers.started(timerStore.lastStarted.label) : ''}</div>
<div class="visually-hidden" aria-live="assertive">{timerStore.lastFinished.length > 0 ? text().timers.finished(timerStore.lastFinished) : ''}</div>

{#if timers.length > 0}
	<section class={['tray', { collapsed }]} aria-label={text().timers.title} bind:offsetHeight={trayHeight}>
		<header class="tray-head">
			<h2 class="tray-title">
				<Icon name="timer" />
				{text().timers.title} <span class="count">{timers.length}</span>
			</h2>
			{#if collapsed && next}
				<span class="summary" aria-hidden="true">{formatTime(seconds(next))}</span>
			{:else if collapsed && doneCount > 0}
				<span class="summary is-done" aria-hidden="true">{text().timers.done}</span>
			{/if}
			<div class="tray-actions">
				{#if doneCount > 0 && !collapsed}
					<button type="button" class="link-btn" onclick={() => timerStore.clearFinished()}>
						{text().timers.clearFinished}
					</button>
				{/if}
				<button
					type="button"
					class="icon-btn small"
					aria-expanded={!collapsed}
					aria-controls="timer-list"
					onclick={toggle}
				>
					<span class="visually-hidden">{collapsed ? text().timers.show : text().timers.hide}</span>
					<svg viewBox="0 0 24 24" aria-hidden="true" class={['chevron', { up: collapsed }]}>
						<path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
					</svg>
				</button>
			</div>
		</header>

		<ul id="timer-list" class="timer-list" hidden={collapsed}>
			{#each timers as t (t.id)}
				{const secs = $derived(seconds(t))}
				<li class={['timer', { 'is-done': t.status === 'done', 'is-paused': t.status === 'paused' }]}>
					<div class="timer-main">
						<span class="time" role="timer" aria-label={text().timers.timeLeft(formatTime(secs), statusText(t))}>
							{t.status === 'done' ? '00:00' : formatTime(secs)}
						</span>
						<div class="timer-text">
							<a class="recipe" href={t.href}>{t.recipeTitle}</a>
							<span class="label" title={t.label}>{t.label}</span>
						</div>
					</div>
					<div
						class="bar"
						role="progressbar"
						aria-label={text().timers.progress(t.label)}
						aria-valuemin={0}
						aria-valuemax={100}
						aria-valuenow={Math.round(progress(t, timerStore.now) * 100)}
					>
						<span style:transform="scaleX({progress(t, timerStore.now)})"></span>
					</div>
					<div class="controls">
						{#if t.status === 'running'}
							<button type="button" class="icon-btn small" onclick={() => timerStore.pause(t.id)}>
								<Icon name="pause" /><span class="visually-hidden">{text().timers.pause(t.label)}</span>
							</button>
						{:else if t.status === 'paused'}
							<button type="button" class="icon-btn small primary" onclick={() => timerStore.resume(t.id)}>
								<Icon name="play" /><span class="visually-hidden">{text().timers.resume(t.label)}</span>
							</button>
						{:else}
							<span class="visually-hidden">{text().timers.done}</span>
						{/if}
						<button type="button" class="chip-btn" onclick={() => timerStore.add(t.id, 60)}>
							{text().timers.addMinute}<span class="visually-hidden">{text().timers.addMinuteFor(t.label)}</span>
						</button>
						<!-- One row per timer has no room for four buttons: reset shows once the
						     timer is paused or done, and "done" is screen reader text only: the red
						     row, 00:00 and the ring show it (UX pass, 2026-11-28). -->
						{#if t.status !== 'running'}
							<button type="button" class="icon-btn small" onclick={() => timerStore.reset(t.id)}>
								<Icon name="reset" /><span class="visually-hidden">{text().timers.reset(t.label)}</span>
							</button>
						{/if}
						<button type="button" class="icon-btn small" onclick={() => timerStore.dismiss(t.id)}>
							<Icon name="close" /><span class="visually-hidden">{text().timers.dismiss(t.label)}</span>
						</button>
					</div>
				</li>
			{/each}
		</ul>
	</section>
{/if}

<style>
	.tray {
		position: fixed;
		z-index: 40;
		left: 0;
		right: 0;
		/* Above the phone's bottom menu bar. */
		bottom: var(--nav-space, 0px);
		/* A phone keeps most of the page in view; the list inside scrolls. */
		max-height: min(35vh, 26rem);
		display: flex;
		flex-direction: column;
		background: var(--surface);
		border-top: 1px solid var(--border);
		box-shadow: var(--shadow-l);
		border-radius: var(--radius-l) var(--radius-l) 0 0;
		/* The menu bar takes the safe area when it is there. */
		padding-bottom: max(0px, calc(env(safe-area-inset-bottom) - var(--nav-space, 0px)));
	}

	@media (min-width: 48rem) {
		.tray {
			left: auto;
			right: 1rem;
			bottom: 1rem;
			width: 22rem;
			max-height: min(50vh, 26rem);
			border: 1px solid var(--border);
			border-radius: var(--radius-l);
			padding-bottom: 0;
		}
	}

	/* A phone in landscape is wide but short: half its height was too much. */
	@media (max-height: 32rem) {
		.tray {
			max-height: 40vh;
		}
	}

	.tray-head {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.5rem 0.5rem 0.5rem 1rem;
		border-bottom: 1px solid var(--border);
	}

	.collapsed .tray-head {
		border-bottom: 0;
	}

	.tray-title {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		margin: 0;
		font-size: 0.95rem;
		font-weight: 650;
	}

	.count {
		display: inline-grid;
		place-items: center;
		min-width: 1.4rem;
		height: 1.4rem;
		padding: 0 0.35rem;
		border-radius: 999px;
		background: var(--surface-3);
		font-size: 0.78rem;
	}

	.summary {
		font-family: var(--font-mono);
		font-variant-numeric: tabular-nums;
		font-weight: 650;
	}

	.summary.is-done {
		color: var(--done);
	}

	.tray-actions {
		margin-left: auto;
		display: flex;
		align-items: center;
		gap: 0.25rem;
	}

	.link-btn {
		border: 0;
		background: none;
		color: var(--accent);
		font-size: 0.85rem;
		font-weight: 600;
		padding: 0.5rem;
		cursor: pointer;
		border-radius: var(--radius-s);
	}

	.link-btn:hover {
		text-decoration: underline;
	}

	.chevron {
		width: 1.1rem;
		height: 1.1rem;
		transition: transform 0.2s ease;
	}

	.chevron.up {
		transform: rotate(180deg);
	}

	.timer-list {
		list-style: none;
		margin: 0;
		padding: 0.25rem 0;
		overflow-y: auto;
		overscroll-behavior: contain;
	}

	/* One row per timer: time and text on the left, buttons on the right, the bar
	   under them. Three rows (110 px each) covered a third of a phone screen with
	   two timers (UX pass, 2026-11-28). */
	.timer {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		grid-template-areas:
			'main controls'
			'bar bar';
		align-items: center;
		column-gap: 0.5rem;
		padding: 0.45rem 0.75rem 0.5rem 1rem;
		border-bottom: 1px solid var(--border);
	}

	.timer-main {
		grid-area: main;
		min-width: 0;
	}

	.timer .bar {
		grid-area: bar;
	}

	.timer .controls {
		grid-area: controls;
	}

	.timer:last-child {
		border-bottom: 0;
	}

	.timer-main {
		display: flex;
		align-items: center;
		gap: 0.6rem;
	}

	.time {
		font-family: var(--font-mono);
		font-variant-numeric: tabular-nums;
		font-size: 1.3rem;
		font-weight: 650;
		letter-spacing: -0.02em;
		min-width: 5.2ch;
	}

	.timer-text {
		display: flex;
		flex-direction: column;
		min-width: 0;
		line-height: 1.3;
	}

	.recipe {
		font-weight: 600;
		font-size: 0.9rem;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.label {
		color: var(--text-muted);
		font-size: 0.85rem;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.bar {
		height: 3px;
		margin: 0.4rem 0 0;
		border-radius: 999px;
		background: var(--surface-3);
		overflow: hidden;
	}

	.bar span {
		display: block;
		height: 100%;
		background: var(--herb);
		transform-origin: left center;
		transition: transform 0.25s linear;
	}

	.is-paused .bar span {
		background: var(--text-muted);
	}

	.is-paused .time {
		color: var(--text-muted);
	}

	.controls {
		display: flex;
		align-items: center;
		gap: 0.3rem;
	}

	.icon-btn.primary {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--on-accent);
	}

	.chip-btn {
		min-height: var(--control-h-s);
		padding: 0 0.55rem;
		border: 1px solid var(--border-strong);
		border-radius: var(--control-radius);
		background: var(--surface);
		font-size: 0.85rem;
		font-weight: 600;
		cursor: pointer;
	}

	.chip-btn:hover {
		background: var(--surface-2);
	}

	.is-done {
		background: var(--done-soft);
		animation: ring 1.2s ease-in-out infinite;
	}

	.is-done .time {
		color: var(--done);
	}

	.is-done .bar span {
		background: var(--done);
	}

	@keyframes ring {
		0%,
		100% {
			box-shadow: inset 4px 0 0 var(--done);
		}
		50% {
			box-shadow: inset 12px 0 0 var(--done);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.is-done {
			animation: none;
			box-shadow: inset 6px 0 0 var(--done);
		}
	}

	@media print {
		.tray {
			display: none;
		}
	}
</style>
