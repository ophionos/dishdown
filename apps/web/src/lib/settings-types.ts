/**
 * Household settings (#65): the ops of `POST /api/settings`, shared by the
 * server and the client. Types and one pure validator.
 */
import type { ClockFormat } from '@dishdown/core';

export type { ClockFormat };

export const CLOCK_FORMATS: readonly ClockFormat[] = ['24h', '12h'];

export type SettingsOp = { op: 'setClockFormat'; format: ClockFormat };

/** `24h` for anything that is not `12h`. */
export function parseClockFormat(value: unknown): ClockFormat {
	return value === '12h' ? '12h' : '24h';
}

export function parseSettingsOp(body: unknown): SettingsOp | string {
	if (typeof body !== 'object' || body === null || Array.isArray(body)) return 'The body must be a JSON object.';
	const o = body as Record<string, unknown>;
	switch (o.op) {
		case 'setClockFormat':
			if (o.format !== '24h' && o.format !== '12h') return '"format" must be "24h" or "12h".';
			return { op: 'setClockFormat', format: o.format };
		default:
			return 'Unknown "op".';
	}
}
