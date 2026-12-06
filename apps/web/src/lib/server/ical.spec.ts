import { describe, expect, it } from 'vitest';
import type { PlanEntryView } from '#lib/plan-types.ts';
import { buildPlanFeed, escapeText, foldLine, type FeedInput } from './ical.ts';

function entry(over: Partial<PlanEntryView> & Pick<PlanEntryView, 'id'>): PlanEntryView {
	return {
		date: '2026-11-30',
		mealTypeId: 1,
		recipe: null,
		label: null,
		scale: 1,
		redomPortions: null,
		leftoversOf: null,
		onList: false,
		...over
	};
}

const RECIPE = { path: 'Sopa.md', title: 'Sopa de legumes', slug: 'sopa-de-legumes', totalTime: 40, servings: 4, multiplier: 1, nutrition: null };

function feed(over: Partial<FeedInput> = {}): string {
	return buildPlanFeed({
		mealTypes: [
			{ id: 1, name: 'Almoço', takesLeftovers: true, defaultWindow: null },
			{ id: 2, name: 'Jantar', takesLeftovers: true, defaultWindow: null }
		],
		entries: [],
		windows: [],
		origin: 'https://food.example',
		calendarName: 'Dishdown: Plano',
		leftoversWord: 'Sobras',
		now: new Date('2026-11-29T10:00:00.000Z'),
		...over
	});
}

/** The unfolded property lines of each VEVENT. */
function events(ics: string): string[][] {
	const lines = ics.replace(/\r\n /g, '').split('\r\n');
	const out: string[][] = [];
	let current: string[] | null = null;
	for (const l of lines) {
		if (l === 'BEGIN:VEVENT') current = [];
		else if (l === 'END:VEVENT') {
			out.push(current!);
			current = null;
		} else if (current) current.push(l);
	}
	return out;
}

describe('buildPlanFeed', () => {
	it('is a calendar with CRLF lines, and an empty plan has no events', () => {
		const ics = feed();
		expect(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true);
		expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
		expect(ics).toContain('X-WR-CALNAME:Dishdown: Plano');
		expect(ics.replace(/\r\n/g, '')).not.toContain('\n');
		expect(events(ics)).toEqual([]);
	});

	it('makes a meal with a window a timed event, and one without an all-day event', () => {
		const ics = feed({
			entries: [entry({ id: 7, recipe: RECIPE }), entry({ id: 8, mealTypeId: 2, label: 'Pizza fora' })],
			windows: [{ date: '2026-11-30', mealTypeId: 1, window: { kind: 'home', start: 12 * 60 + 30, end: 14 * 60 } }]
		});
		const [lunch, dinner] = events(ics);
		expect(lunch).toEqual([
			'UID:plan-entry-7@dishdown',
			'DTSTAMP:20261129T100000Z',
			'DTSTART:20261130T123000',
			'DTEND:20261130T140000',
			'SUMMARY:Almoço: Sopa de legumes',
			'URL:https://food.example/recipes/sopa-de-legumes',
			'DESCRIPTION:Sopa de legumes\\nhttps://food.example/recipes/sopa-de-legumes'
		]);
		expect(dinner).toEqual([
			'UID:plan-entry-8@dishdown',
			'DTSTAMP:20261129T100000Z',
			'DTSTART;VALUE=DATE:20261130',
			'DTEND;VALUE=DATE:20261201',
			'TRANSP:TRANSPARENT',
			'SUMMARY:Jantar: Pizza fora'
		]);
	});

	it('names leftovers, leaves out "not at home" meals and the queue, and ends a late window the next day', () => {
		const ics = feed({
			entries: [
				entry({ id: 1, date: '2026-12-31', mealTypeId: 2, recipe: RECIPE, leftoversOf: { id: 9, date: '2026-12-30', title: 'x' } }),
				entry({ id: 2, recipe: RECIPE }),
				entry({ id: 3, date: null, recipe: RECIPE })
			],
			windows: [
				{ date: '2026-12-31', mealTypeId: 2, window: { kind: 'home', start: 22 * 60, end: 60 } },
				{ date: '2026-11-30', mealTypeId: 1, window: { kind: 'away' } }
			]
		});
		const all = events(ics);
		expect(all).toHaveLength(1);
		expect(all[0]).toContain('SUMMARY:Jantar: Sobras: Sopa de legumes');
		expect(all[0]).toContain('DTSTART:20261231T220000');
		expect(all[0]).toContain('DTEND:20270101T010000');
	});

	it('names the leftovers of a custom meal by its label, with no link', () => {
		const ics = feed({
			entries: [entry({ id: 5, label: 'Bacalhau da avó', leftoversOf: { id: 8, date: '2026-11-29', title: 'Bacalhau da avó' } })]
		});
		const [event] = events(ics);
		expect(event).toContain('SUMMARY:Almoço: Sobras: Bacalhau da avó');
		expect(event!.some((l) => l.startsWith('URL:'))).toBe(false);
	});

	it('has no link for a recipe that is no longer in the index', () => {
		const ics = feed({ entries: [entry({ id: 4, recipe: { ...RECIPE, slug: null } })] });
		expect(events(ics)[0]!.some((l) => l.startsWith('URL:'))).toBe(false);
	});
});

describe('escapeText and foldLine', () => {
	it('escapes the TEXT specials', () => {
		expect(escapeText('a,b;c\\d\ne\r\nf')).toBe('a\\,b\\;c\\\\d\\ne\\nf');
	});

	it('folds at 75 octets without splitting a character', () => {
		const line = `SUMMARY:${'ç'.repeat(60)}`;
		const folded = foldLine(line);
		const parts = folded.split('\r\n ');
		expect(parts.length).toBeGreaterThan(1);
		for (const [i, p] of parts.entries()) expect(new TextEncoder().encode(p).length).toBeLessThanOrEqual(i === 0 ? 75 : 74);
		expect(parts.join('')).toBe(line);
		expect(foldLine('SHORT:x')).toBe('SHORT:x');
	});
});
