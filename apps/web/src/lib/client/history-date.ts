import { isPlanDate } from '@dishdown/core';

/**
 * A cook-history date for display. Core's cook history keeps any non-empty date
 * text (a hand-edited note can hold "2026-8-1"), and `Intl` throws a RangeError
 * for a date it cannot read. Text that is not a plan date is shown as it is.
 */
export function formatHistoryDate(value: string, format: Pick<Intl.DateTimeFormat, 'format'>): string {
	if (!isPlanDate(value)) return value;
	return format.format(new Date(`${value}T00:00:00Z`));
}
