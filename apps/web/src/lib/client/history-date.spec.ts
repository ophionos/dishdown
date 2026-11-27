import { describe, expect, it } from 'vitest';
import { formatHistoryDate } from './history-date.ts';

const format = new Intl.DateTimeFormat('en', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' });

describe('formatHistoryDate', () => {
	it('formats a plan date', () => {
		expect(formatHistoryDate('2026-08-01', format)).toBe('August 1, 2026');
	});

	it('shows text that is not a plan date as it is, and never throws', () => {
		for (const text of ['2026-8-1', 'ontem', '2026-02-30', '9999-12-31', '0050-01-01', '2026-08-01T10:00']) {
			expect(formatHistoryDate(text, format), text).toBe(text);
		}
	});
});
