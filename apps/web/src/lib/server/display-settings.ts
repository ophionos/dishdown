/**
 * Household display settings (#65), kept in `app_setting`. Today: the clock
 * format of the plan windows (`display.clockFormat`, `24h` or `12h`). One value
 * for the household, not per device.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { ClockFormat } from '@dishdown/core';
import { parseClockFormat } from '#lib/settings-types.ts';

export const SETTING_CLOCK_FORMAT = 'display.clockFormat';

export class DisplaySettings {
	constructor(private readonly db: DatabaseSync) {}

	/** `24h` when nothing is stored or the stored value is unknown. */
	clockFormat(): ClockFormat {
		const row = this.db.prepare('SELECT value FROM app_setting WHERE key = ?').get(SETTING_CLOCK_FORMAT) as { value: string } | undefined;
		return parseClockFormat(row?.value);
	}

	setClockFormat(format: ClockFormat): void {
		this.db
			.prepare('INSERT INTO app_setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
			.run(SETTING_CLOCK_FORMAT, format);
	}
}
