/**
 * The timer completion sound, made with the Web Audio API (no audio files).
 *
 * Browsers start an AudioContext only after a user gesture. primeAudio() runs
 * in the click that starts a timer, so the later beep can play. After a full
 * reload there is no gesture yet, and the beep can fail silently: the tray
 * still shows the finished state and announces it.
 */

let ctx: AudioContext | null = null;

function getContext(): AudioContext | null {
	if (typeof window === 'undefined') return null;
	try {
		if (!ctx) {
			const Ctor =
				window.AudioContext ??
				(window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
			if (!Ctor) return null;
			ctx = new Ctor();
		}
		return ctx;
	} catch {
		return null;
	}
}

/** Creates or resumes the shared AudioContext. Call it from a click handler. */
export function primeAudio(): void {
	const c = getContext();
	if (c && c.state === 'suspended') void c.resume().catch(() => {});
}

/** Three short 880 Hz beeps, as the plugin's chime, plus a vibration where supported. */
export function playCompletionBeep(): void {
	try {
		navigator.vibrate?.([200, 100, 200, 100, 200]);
	} catch {
		// Vibration is optional.
	}
	const c = getContext();
	if (!c) return;
	try {
		if (c.state === 'suspended') void c.resume().catch(() => {});
		const start = c.currentTime + 0.02;
		for (let i = 0; i < 3; i++) {
			const t = start + i * 0.32;
			const osc = c.createOscillator();
			const gain = c.createGain();
			osc.type = 'sine';
			osc.frequency.value = 880;
			gain.gain.setValueAtTime(0.0001, t);
			gain.gain.exponentialRampToValueAtTime(0.35, t + 0.02);
			gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
			osc.connect(gain);
			gain.connect(c.destination);
			osc.start(t);
			osc.stop(t + 0.25);
		}
	} catch {
		// Audio is unavailable; the visual finished state still shows.
	}
}
