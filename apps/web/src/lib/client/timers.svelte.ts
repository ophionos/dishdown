/**
 * The timer tray's state: one module-level store, so timers survive
 * client-side navigation. Timers are also saved to localStorage (end
 * timestamps, not counters), so they survive a full reload and stay correct
 * in a backgrounded tab. The arithmetic is in timer-math.ts.
 *
 * The server also evaluates this module, and module state on the server is
 * shared by every request. Nothing here reads storage at import time, and
 * every change is a no-op outside the browser. The layout calls init() after
 * mount, so the server HTML (an empty tray) matches the first client render.
 */
import { browser } from '$app/env';
import { playCompletionBeep, primeAudio } from './beep.ts';
import {
	addTime,
	appendTimer,
	createTimer,
	deserializeTimers,
	makeTimerId,
	pauseTimer,
	resetTimer,
	resumeTimer,
	serializeTimers,
	settleTimers,
	TIMER_STORAGE_KEY,
	type NewTimer,
	type TimerRecord
} from './timer-math.ts';

const TICK_MS = 250;

class TimerStore {
	timers = $state<TimerRecord[]>([]);
	/** The clock the tray renders against. Updated by the tick while a timer runs. */
	now = $state(0);
	/** Text for the tray's polite live region (a timer started). */
	announcement = $state('');
	/** Text for the tray's assertive live region (a timer finished). */
	alert = $state('');

	#started = false;
	#interval: ReturnType<typeof setInterval> | null = null;

	/** Loads saved timers and starts listening. Safe to call more than once. */
	init(): void {
		if (!browser || this.#started) return;
		this.#started = true;
		this.now = Date.now();
		this.timers = this.#load();
		// Timers that ended while the page was closed show as finished, without a beep:
		// there has been no user gesture yet, so the audio would fail anyway.
		const settled = settleTimers(this.timers, this.now);
		if (settled.finished.length > 0) {
			this.timers = settled.timers;
			this.#save();
		}
		window.addEventListener('storage', this.#onStorage);
		document.addEventListener('visibilitychange', this.#onVisible);
		this.#sync();
	}

	start(input: NewTimer): TimerRecord | null {
		if (!browser) return null;
		this.init();
		primeAudio();
		const now = Date.now();
		this.now = now;
		const timer = createTimer(input, now, makeTimerId(now));
		this.timers = appendTimer(this.timers, timer);
		this.announcement = `Timer started: ${timer.label}`;
		this.#commit();
		return timer;
	}

	pause(id: string): void {
		this.#update(id, (t, now) => pauseTimer(t, now));
	}

	resume(id: string): void {
		primeAudio();
		this.#update(id, (t, now) => resumeTimer(t, now));
	}

	reset(id: string): void {
		this.#update(id, (t) => resetTimer(t));
	}

	add(id: string, seconds: number): void {
		primeAudio();
		this.#update(id, (t, now) => addTime(t, seconds * 1000, now));
	}

	dismiss(id: string): void {
		if (!browser) return;
		this.timers = this.timers.filter((t) => t.id !== id);
		this.#commit();
	}

	clearFinished(): void {
		if (!browser) return;
		this.timers = this.timers.filter((t) => t.status !== 'done');
		this.#commit();
	}

	#update(id: string, fn: (t: TimerRecord, now: number) => TimerRecord): void {
		if (!browser) return;
		const now = Date.now();
		this.now = now;
		this.timers = this.timers.map((t) => (t.id === id ? fn(t, now) : t));
		this.#commit();
	}

	#commit(): void {
		this.#save();
		this.#sync();
	}

	/** Runs the tick only while a timer is running. */
	#sync(): void {
		const running = this.timers.some((t) => t.status === 'running');
		if (running && this.#interval === null) {
			this.#interval = setInterval(() => this.#tick(), TICK_MS);
		} else if (!running && this.#interval !== null) {
			clearInterval(this.#interval);
			this.#interval = null;
		}
	}

	#tick(): void {
		this.now = Date.now();
		const { timers, finished } = settleTimers(this.timers, this.now);
		if (finished.length === 0) return;
		this.timers = timers;
		this.alert = `Timer done: ${finished.map((t) => `${t.recipeTitle}, ${t.label}`).join('; ')}`;
		playCompletionBeep();
		this.#commit();
	}

	#onVisible = (): void => {
		if (document.visibilityState === 'visible') this.#tick();
	};

	/** Another tab changed the timers: take its list. */
	#onStorage = (event: StorageEvent): void => {
		if (event.key !== TIMER_STORAGE_KEY) return;
		this.now = Date.now();
		this.timers = settleTimers(deserializeTimers(event.newValue), this.now).timers;
		this.#sync();
	};

	#load(): TimerRecord[] {
		try {
			return deserializeTimers(window.localStorage.getItem(TIMER_STORAGE_KEY));
		} catch {
			return [];
		}
	}

	#save(): void {
		try {
			if (this.timers.length === 0) window.localStorage.removeItem(TIMER_STORAGE_KEY);
			else window.localStorage.setItem(TIMER_STORAGE_KEY, serializeTimers(this.timers));
		} catch {
			// Storage can be full, blocked or missing (private mode). Timers still work until reload.
		}
	}
}

export const timerStore = new TimerStore();
