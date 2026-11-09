/**
 * Keeps the screen awake in cook mode with the Screen Wake Lock API.
 *
 * The browser releases the lock when the tab is hidden, so the lock is
 * requested again when the tab becomes visible. The API exists only in a
 * secure context (https or localhost); elsewhere `supported` is false and
 * cook mode only enlarges the text.
 */
export type WakeLockState = 'off' | 'pending' | 'on' | 'unsupported' | 'failed';

export class ScreenWakeLock {
	state = $state<WakeLockState>('off');

	#wanted = false;
	#sentinel: WakeLockSentinel | null = null;
	#listening = false;

	get supported(): boolean {
		return typeof navigator !== 'undefined' && 'wakeLock' in navigator && window.isSecureContext;
	}

	async enable(): Promise<void> {
		this.#wanted = true;
		if (!this.supported) {
			this.state = 'unsupported';
			return;
		}
		if (!this.#listening) {
			document.addEventListener('visibilitychange', this.#onVisible);
			this.#listening = true;
		}
		await this.#acquire();
	}

	async disable(): Promise<void> {
		this.#wanted = false;
		if (this.#listening) {
			document.removeEventListener('visibilitychange', this.#onVisible);
			this.#listening = false;
		}
		const s = this.#sentinel;
		this.#sentinel = null;
		this.state = 'off';
		try {
			await s?.release();
		} catch {
			// Already released.
		}
	}

	async #acquire(): Promise<void> {
		if (!this.#wanted || document.visibilityState !== 'visible') return;
		if (this.#sentinel && !this.#sentinel.released) return;
		this.state = 'pending';
		try {
			const sentinel = await navigator.wakeLock.request('screen');
			if (!this.#wanted) {
				await sentinel.release();
				return;
			}
			this.#sentinel = sentinel;
			this.state = 'on';
			sentinel.addEventListener('release', () => {
				if (this.#sentinel === sentinel) {
					this.#sentinel = null;
					// Released by the browser (tab hidden); visibilitychange asks again.
					if (this.#wanted) this.state = 'pending';
				}
			});
		} catch {
			// For example: battery saver, or the document is not visible.
			if (this.#wanted) this.state = 'failed';
		}
	}

	#onVisible = (): void => {
		if (document.visibilityState === 'visible') void this.#acquire();
	};
}
