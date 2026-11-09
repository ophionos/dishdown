import { describe, expect, it } from 'vitest';
import {
	addTime,
	appendTimer,
	createTimer,
	deserializeTimers,
	makeTimerId,
	MAX_TIMERS,
	pauseTimer,
	progress,
	remainingMs,
	remainingSeconds,
	resetTimer,
	resumeTimer,
	serializeTimers,
	settleTimers,
	type TimerRecord
} from './timer-math.ts';

const T0 = 1_700_000_000_000;
const input = { label: 'Cozer 10 minutos', recipeTitle: 'Arroz', href: '/recipes/arroz', seconds: 600 };

function make(seconds = 600, now = T0, id = 'a'): TimerRecord {
	return createTimer({ ...input, seconds }, now, id);
}

describe('timer maths', () => {
	it('computes remaining time from the end timestamp', () => {
		const t = make();
		expect(t.status).toBe('running');
		expect(remainingMs(t, T0)).toBe(600_000);
		expect(remainingMs(t, T0 + 59_500)).toBe(540_500);
		expect(remainingSeconds(t, T0 + 59_500)).toBe(541);
		expect(remainingMs(t, T0 + 700_000)).toBe(0);
		expect(progress(t, T0 + 300_000)).toBeCloseTo(0.5);
	});

	it('stays correct over a long gap (a backgrounded tab does not drift)', () => {
		const t = make(3600);
		expect(remainingSeconds(t, T0 + 45 * 60_000)).toBe(15 * 60);
	});

	it('pauses, keeps the remaining time, and resumes from it', () => {
		const t = make();
		const paused = pauseTimer(t, T0 + 100_000);
		expect(paused.status).toBe('paused');
		expect(remainingMs(paused, T0 + 999_999)).toBe(500_000);
		const resumed = resumeTimer(paused, T0 + 200_000);
		expect(resumed.status).toBe('running');
		expect(resumed.endsAt).toBe(T0 + 700_000);
		expect(remainingMs(resumed, T0 + 250_000)).toBe(450_000);
	});

	it('pausing after the end finishes the timer', () => {
		const t = pauseTimer(make(), T0 + 600_001);
		expect(t.status).toBe('done');
		expect(t.finishedAt).toBe(T0 + 600_000);
	});

	it('resets to the full length, paused', () => {
		const t = resetTimer(settleTimers([make()], T0 + 700_000).timers[0]!);
		expect(t.status).toBe('paused');
		expect(remainingMs(t, T0)).toBe(600_000);
		expect(t.finishedAt).toBeNull();
	});

	it('adds time to running, paused and finished timers', () => {
		const running = addTime(make(), 60_000, T0);
		expect(remainingMs(running, T0)).toBe(660_000);
		expect(running.durationMs).toBe(660_000);
		const paused = addTime(pauseTimer(make(), T0), -30_000, T0);
		expect(remainingMs(paused, T0)).toBe(570_000);
		const finished = settleTimers([make(60)], T0 + 61_000).timers[0]!;
		const again = addTime(finished, 60_000, T0 + 70_000);
		expect(again.status).toBe('running');
		expect(remainingMs(again, T0 + 70_000)).toBe(60_000);
		expect(addTime(make(), -700_000, T0).status).toBe('done');
	});

	it('settles finished timers and reports them once', () => {
		const timers = [make(60, T0, 'a'), make(600, T0, 'b')];
		const none = settleTimers(timers, T0 + 30_000);
		expect(none.finished).toHaveLength(0);
		expect(none.timers).toBe(timers);
		const one = settleTimers(timers, T0 + 60_000);
		expect(one.finished.map((t) => t.id)).toEqual(['a']);
		expect(one.timers[0]!.status).toBe('done');
		expect(settleTimers(one.timers, T0 + 61_000).finished).toHaveLength(0);
	});

	it('clamps the duration to between 1 second and 24 hours', () => {
		expect(make(0).durationMs).toBe(1000);
		expect(make(10 * 24 * 3600).durationMs).toBe(24 * 3600 * 1000);
		expect(make(Number.NaN).durationMs).toBe(1000);
	});

	it('keeps at most MAX_TIMERS, dropping the oldest finished first', () => {
		let list: TimerRecord[] = [make(1, T0, 'done-1')];
		list = settleTimers(list, T0 + 5000).timers;
		for (let i = 0; i < MAX_TIMERS - 1; i++) list = appendTimer(list, make(600, T0, `r${i}`));
		expect(list).toHaveLength(MAX_TIMERS);
		list = appendTimer(list, make(600, T0, 'new'));
		expect(list).toHaveLength(MAX_TIMERS);
		expect(list.some((t) => t.id === 'done-1')).toBe(false);
		list = appendTimer(list, make(600, T0, 'newer'));
		expect(list[0]!.id).toBe('r1');
	});

	it('makes ids without crypto', () => {
		expect(makeTimerId(T0, () => 0.5)).toMatch(/^[0-9a-z]+-[0-9a-z]+$/);
		expect(makeTimerId(T0, () => 0.1)).not.toBe(makeTimerId(T0, () => 0.2));
	});
});

describe('timer storage', () => {
	it('round-trips running, paused and finished timers', () => {
		const list = [make(600, T0, 'a'), pauseTimer(make(300, T0, 'b'), T0 + 1000), settleTimers([make(1, T0, 'c')], T0 + 2000).timers[0]!];
		expect(deserializeTimers(serializeTimers(list))).toEqual(list);
	});

	it('shows a timer that ended while the page was closed as finished after reload', () => {
		const saved = serializeTimers([make(60)]);
		// The page reloads ten minutes later.
		const loaded = deserializeTimers(saved);
		const { timers, finished } = settleTimers(loaded, T0 + 10 * 60_000);
		expect(finished).toHaveLength(1);
		expect(timers[0]!.status).toBe('done');
		expect(timers[0]!.finishedAt).toBe(T0 + 60_000);
	});

	it('gives [] for missing or bad JSON', () => {
		expect(deserializeTimers(null)).toEqual([]);
		expect(deserializeTimers('')).toEqual([]);
		expect(deserializeTimers('{not json')).toEqual([]);
		expect(deserializeTimers('{"a":1}')).toEqual([]);
	});

	it('drops entries with a wrong shape, an off-site href or a duplicate id', () => {
		const good = make(600, T0, 'ok');
		const raw = JSON.stringify([
			good,
			{ ...good, id: 'x1', status: 'running', endsAt: null },
			{ ...good, id: 'x2', durationMs: -5 },
			{ ...good, id: 'x3', href: 'https://evil.example/' },
			{ ...good, id: 'x4', href: '//evil.example/' },
			{ ...good, id: 'x5', status: 'ringing' },
			{ ...good, id: 'x6', endsAt: 'soon' },
			{ ...good },
			42,
			null
		]);
		expect(deserializeTimers(raw).map((t) => t.id)).toEqual(['ok']);
	});

	it('keeps a label with CRLF text as stored (the label is display text only)', () => {
		const t = createTimer({ ...input, label: 'Cozer\r\n10 minutos' }, T0, 'crlf');
		expect(deserializeTimers(serializeTimers([t]))[0]!.label).toBe('Cozer\r\n10 minutos');
	});
});
