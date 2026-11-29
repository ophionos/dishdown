<script lang="ts">
	import type { ClockFormat } from '@dishdown/core';
	import { fromParts, hourOptions, MERIDIEMS, minuteOptions, toParts, type Meridiem } from '#lib/client/clock-parts.ts';
	import { t } from '#lib/i18n/use.svelte.ts';

	/**
	 * A time of day as selects (#65), in the household's clock: hour (0-23) and
	 * minute, or hour (1-12), minute and AM/PM. `value` is minutes after
	 * midnight, or null while a part is empty. Replaces `<input type="time">`,
	 * which follows the device's locale and cannot be forced to 12h or 24h.
	 */
	let {
		value = $bindable<number | null>(null),
		format,
		label
	}: {
		value?: number | null;
		format: ClockFormat;
		/** The name of the group for a screen reader ("From", "To"). */
		label: string;
	} = $props();

	// The selects' values; '' is the empty option.
	let hour = $state('');
	let minute = $state('');
	let meridiem = $state('');

	function load(minutes: number): void {
		const parts = toParts(minutes, format);
		hour = String(parts.hour);
		minute = String(parts.minute);
		meridiem = parts.meridiem ?? '';
	}

	function compose(): number | null {
		return fromParts(
			{
				hour: hour === '' ? null : Number(hour),
				minute: minute === '' ? null : Number(minute),
				meridiem: meridiem === '' ? null : (meridiem as Meridiem)
			},
			format
		);
	}

	// The value from outside (the window being opened, a changed format) fills the
	// selects. A partly filled picker has no value and keeps what the user chose.
	$effect(() => {
		if (value !== null && compose() !== value) load(value);
	});

	function commit(): void {
		value = compose();
	}

	const minutes = $derived(minuteOptions(minute === '' ? null : Number(minute)));
	const two = (n: number): string => String(n).padStart(2, '0');
</script>

<span class="clock" role="group" aria-label={label}>
	<select
		aria-label={t().clockInput.hour}
		required
		value={hour}
		onchange={(e) => {
			hour = e.currentTarget.value;
			commit();
		}}
	>
		<option value=""></option>
		{#each hourOptions(format) as h (h)}
			<option value={String(h)}>{format === '24h' ? two(h) : h}</option>
		{/each}
	</select>
	<span aria-hidden="true">:</span>
	<select
		aria-label={t().clockInput.minute}
		required
		value={minute}
		onchange={(e) => {
			minute = e.currentTarget.value;
			commit();
		}}
	>
		<option value=""></option>
		{#each minutes as m (m)}
			<option value={String(m)}>{two(m)}</option>
		{/each}
	</select>
	{#if format === '12h'}
		<select
			aria-label={t().clockInput.meridiem}
			required
			value={meridiem}
			onchange={(e) => {
				meridiem = e.currentTarget.value;
				commit();
			}}
		>
			<option value=""></option>
			{#each MERIDIEMS as m (m)}
				<option value={m}>{m}</option>
			{/each}
		</select>
	{/if}
</span>

<style>
	.clock {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
	}
</style>
