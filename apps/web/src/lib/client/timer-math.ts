/**
 * Pure timer arithmetic for the timer tray. No DOM, no storage, no clock:
 * every function takes `now` (epoch ms), so the tests can drive time and a
 * backgrounded tab stays correct (remaining time always comes from the end
 * timestamp, never from counting ticks).
 */

export type TimerStatus = 'running' | 'paused' | 'done';

export interface TimerRecord {
	id: string;
	/** Short text from the step, for example "Cozer o arroz 15 minutos". */
	label: string;
	/** Title of the recipe that started the timer. */
	recipeTitle: string;
	/** Link back to that recipe, for example "/recipes/arroz-de-tomate". */
	href: string;
	/** Full length of the timer in ms. */
	durationMs: number;
	status: TimerStatus;
	/** When a running timer reaches zero, epoch ms. Null unless running. */
	endsAt: number | null;
	/** Time left while paused, in ms. Null unless paused. */
	pausedRemainingMs: number | null;
	/** When the timer reached zero, epoch ms. Null unless done. */
	finishedAt: number | null;
}

export interface NewTimer {
	label: string;
	recipeTitle: string;
	href: string;
	seconds: number;
}

/** The most timers the tray keeps. Starting one more drops the oldest finished, then the oldest. */
export const MAX_TIMERS = 12;
/** The longest timer the tray accepts: 24 hours. */
export const MAX_DURATION_MS = 24 * 60 * 60 * 1000;

export function createTimer(input: NewTimer, now: number, id: string): TimerRecord {
	const durationMs = clampDuration(input.seconds * 1000);
	return {
		id,
		label: input.label,
		recipeTitle: input.recipeTitle,
		href: input.href,
		durationMs,
		status: 'running',
		endsAt: now + durationMs,
		pausedRemainingMs: null,
		finishedAt: null
	};
}

function clampDuration(ms: number): number {
	if (!Number.isFinite(ms)) return 1000;
	return Math.min(MAX_DURATION_MS, Math.max(1000, Math.round(ms)));
}

/** Time left in ms, never negative. */
export function remainingMs(timer: TimerRecord, now: number): number {
	switch (timer.status) {
		case 'running':
			return Math.max(0, (timer.endsAt ?? now) - now);
		case 'paused':
			return Math.max(0, timer.pausedRemainingMs ?? 0);
		case 'done':
			return 0;
	}
}

/** Whole seconds left, rounded up, so the display shows 00:01 until the very end. */
export function remainingSeconds(timer: TimerRecord, now: number): number {
	return Math.ceil(remainingMs(timer, now) / 1000);
}

/** Elapsed fraction from 0 to 1, for a progress bar. */
export function progress(timer: TimerRecord, now: number): number {
	if (timer.durationMs <= 0) return 1;
	return Math.min(1, Math.max(0, 1 - remainingMs(timer, now) / timer.durationMs));
}

function done(timer: TimerRecord, finishedAt: number): TimerRecord {
	return { ...timer, status: 'done', endsAt: null, pausedRemainingMs: null, finishedAt };
}

export function pauseTimer(timer: TimerRecord, now: number): TimerRecord {
	if (timer.status !== 'running') return timer;
	const left = remainingMs(timer, now);
	if (left <= 0) return done(timer, timer.endsAt ?? now);
	return { ...timer, status: 'paused', endsAt: null, pausedRemainingMs: left };
}

export function resumeTimer(timer: TimerRecord, now: number): TimerRecord {
	if (timer.status !== 'paused') return timer;
	const left = timer.pausedRemainingMs ?? 0;
	if (left <= 0) return done(timer, now);
	return { ...timer, status: 'running', endsAt: now + left, pausedRemainingMs: null };
}

/** Back to the full length, paused. */
export function resetTimer(timer: TimerRecord): TimerRecord {
	return {
		...timer,
		status: 'paused',
		endsAt: null,
		pausedRemainingMs: timer.durationMs,
		finishedAt: null
	};
}

/**
 * Adds (or with a negative delta, removes) time. A finished timer restarts
 * with the added time. Removing more time than is left finishes the timer.
 */
export function addTime(timer: TimerRecord, deltaMs: number, now: number): TimerRecord {
	if (timer.status === 'done') {
		if (deltaMs <= 0) return timer;
		const ms = clampDuration(deltaMs);
		return { ...timer, status: 'running', endsAt: now + ms, pausedRemainingMs: null, finishedAt: null };
	}
	const left = remainingMs(timer, now) + deltaMs;
	if (left <= 0) return done(timer, now);
	const ms = Math.min(MAX_DURATION_MS, left);
	const durationMs = Math.min(MAX_DURATION_MS, Math.max(timer.durationMs, ms));
	return timer.status === 'running'
		? { ...timer, durationMs, endsAt: now + ms }
		: { ...timer, durationMs, pausedRemainingMs: ms };
}

export interface SettleResult {
	timers: TimerRecord[];
	/** The timers that reached zero in this call. */
	finished: TimerRecord[];
}

/**
 * Marks every running timer whose end time has passed as done. Returns the
 * same array object when nothing changed, so a caller can skip a write.
 */
export function settleTimers(timers: TimerRecord[], now: number): SettleResult {
	const finished: TimerRecord[] = [];
	const next = timers.map((timer) => {
		if (timer.status === 'running' && (timer.endsAt ?? 0) <= now) {
			const d = done(timer, timer.endsAt ?? now);
			finished.push(d);
			return d;
		}
		return timer;
	});
	return { timers: finished.length > 0 ? next : timers, finished };
}

/** Adds a timer at the end and keeps the list within MAX_TIMERS. */
export function appendTimer(timers: TimerRecord[], timer: TimerRecord): TimerRecord[] {
	const next = [...timers, timer];
	while (next.length > MAX_TIMERS) {
		const oldestDone = next.findIndex((t) => t.status === 'done');
		next.splice(oldestDone >= 0 ? oldestDone : 0, 1);
	}
	return next;
}

// --- Storage ---------------------------------------------------------------

export const TIMER_STORAGE_KEY = 'dishdown.timers.v1';

export function serializeTimers(timers: TimerRecord[]): string {
	return JSON.stringify(timers);
}

function isFiniteNumber(v: unknown): v is number {
	return typeof v === 'number' && Number.isFinite(v);
}

function numberOrNull(v: unknown): number | null | undefined {
	if (v === null) return null;
	return isFiniteNumber(v) ? v : undefined;
}

/** One stored entry, or null when its shape is wrong. */
function readTimer(value: unknown): TimerRecord | null {
	if (typeof value !== 'object' || value === null) return null;
	const v = value as Record<string, unknown>;
	if (typeof v.id !== 'string' || v.id === '') return null;
	if (typeof v.label !== 'string' || typeof v.recipeTitle !== 'string' || typeof v.href !== 'string') return null;
	// Only same-site paths: the tray renders href as a link.
	if (!v.href.startsWith('/') || v.href.startsWith('//')) return null;
	if (!isFiniteNumber(v.durationMs) || v.durationMs <= 0 || v.durationMs > MAX_DURATION_MS) return null;
	if (v.status !== 'running' && v.status !== 'paused' && v.status !== 'done') return null;
	const endsAt = numberOrNull(v.endsAt);
	const pausedRemainingMs = numberOrNull(v.pausedRemainingMs);
	const finishedAt = numberOrNull(v.finishedAt);
	if (endsAt === undefined || pausedRemainingMs === undefined || finishedAt === undefined) return null;
	if (v.status === 'running' && endsAt === null) return null;
	if (v.status === 'paused' && pausedRemainingMs === null) return null;
	return {
		id: v.id,
		label: v.label.slice(0, 200),
		recipeTitle: v.recipeTitle.slice(0, 200),
		href: v.href,
		durationMs: v.durationMs,
		status: v.status,
		endsAt: v.status === 'running' ? endsAt : null,
		pausedRemainingMs: v.status === 'paused' ? Math.min(pausedRemainingMs ?? 0, MAX_DURATION_MS) : null,
		finishedAt: v.status === 'done' ? (finishedAt ?? 0) : null
	};
}

/** Stored timers. Bad JSON gives []. Entries with a wrong shape or a duplicate id are dropped. */
export function deserializeTimers(raw: string | null): TimerRecord[] {
	if (!raw) return [];
	let data: unknown;
	try {
		data = JSON.parse(raw);
	} catch {
		return [];
	}
	if (!Array.isArray(data)) return [];
	const seen = new Set<string>();
	const out: TimerRecord[] = [];
	for (const entry of data) {
		const timer = readTimer(entry);
		if (!timer || seen.has(timer.id)) continue;
		seen.add(timer.id);
		out.push(timer);
	}
	return out.slice(-MAX_TIMERS);
}

/**
 * An id that does not need `crypto.randomUUID`, which exists only in a
 * secure context (plain http on a LAN address has none).
 */
export function makeTimerId(now: number, random: () => number = Math.random): string {
	return `${now.toString(36)}-${Math.floor(random() * 0x100000000).toString(36)}`;
}
