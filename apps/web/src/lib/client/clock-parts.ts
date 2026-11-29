/**
 * The parts of the clock picker (#65): minutes after midnight to and from the
 * selects' values, for the 24h clock (hour 0-23) and the 12h clock (hour 1-12
 * and AM/PM). Pure; `ClockInput.svelte` binds the selects to these.
 */
import type { ClockFormat } from '@dishdown/core';

export type Meridiem = 'AM' | 'PM';

export interface ClockParts {
	hour: number;
	minute: number;
	/** Only in the 12h clock. */
	meridiem?: Meridiem;
}

export const MINUTE_STEP = 5;
export const MERIDIEMS: readonly Meridiem[] = ['AM', 'PM'];

/** Minutes after midnight to select values. 1440 (midnight, end of day) reads as 0:00. */
export function toParts(minutes: number, format: ClockFormat): ClockParts {
	const day = ((Math.round(minutes) % 1440) + 1440) % 1440;
	const h = Math.floor(day / 60);
	const minute = day % 60;
	if (format === '24h') return { hour: h, minute };
	return { hour: h % 12 === 0 ? 12 : h % 12, minute, meridiem: h < 12 ? 'AM' : 'PM' };
}

/** Select values to minutes after midnight; null while a part is missing or out of range. */
export function fromParts(parts: { hour: number | null; minute: number | null; meridiem?: Meridiem | null }, format: ClockFormat): number | null {
	const { hour, minute, meridiem } = parts;
	if (hour === null || minute === null || !Number.isInteger(hour) || !Number.isInteger(minute)) return null;
	if (minute < 0 || minute > 59) return null;
	if (format === '24h') return hour < 0 || hour > 23 ? null : hour * 60 + minute;
	if (hour < 1 || hour > 12 || (meridiem !== 'AM' && meridiem !== 'PM')) return null;
	return ((hour % 12) + (meridiem === 'PM' ? 12 : 0)) * 60 + minute;
}

/** 0-23, or 1-12. */
export function hourOptions(format: ClockFormat): number[] {
	return format === '24h' ? Array.from({ length: 24 }, (_, i) => i) : Array.from({ length: 12 }, (_, i) => i + 1);
}

/** Every 5 minutes, plus the current minute when it is not on the step. */
export function minuteOptions(current: number | null): number[] {
	const options = Array.from({ length: 60 / MINUTE_STEP }, (_, i) => i * MINUTE_STEP);
	if (current !== null && Number.isInteger(current) && current >= 0 && current < 60 && !options.includes(current)) {
		options.push(current);
		options.sort((a, b) => a - b);
	}
	return options;
}
