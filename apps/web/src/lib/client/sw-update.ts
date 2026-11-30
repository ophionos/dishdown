/**
 * Update prompt for the service worker. A new worker waits (the worker never
 * calls `skipWaiting()` on its own). This module reports the wait, and
 * `applyUpdate()` asks the waiting worker to take over, then reloads the page
 * on `controllerchange`. Only the structural types are used here, so a spec
 * can pass fake objects.
 */

export interface UpdateWorker extends EventTarget {
	state: string;
	postMessage(message: unknown): void;
}

export interface UpdateRegistration extends EventTarget {
	waiting: UpdateWorker | null;
	installing: UpdateWorker | null;
}

export interface UpdateContainer extends EventTarget {
	controller: object | null;
}

export interface UpdateOptions {
	/** Called when an update is waiting. It can be called more than once. */
	onWaiting: () => void;
	reload: () => void;
}

export interface UpdateWatch {
	/** Ask the waiting worker to take over; the page reloads when it has. */
	applyUpdate: () => void;
	stop: () => void;
}

export function watchUpdate(registration: UpdateRegistration, container: UpdateContainer, options: UpdateOptions): UpdateWatch {
	let applied = false;
	let reloaded = false;
	let stopped = false;
	let tracked: UpdateWorker | null = null;

	// No controller means a first install: nothing to update.
	const report = () => {
		if (!stopped && container.controller) options.onWaiting();
	};

	const onStateChange = () => {
		if (tracked?.state === 'installed') report();
	};

	const onUpdateFound = () => {
		tracked?.removeEventListener('statechange', onStateChange);
		tracked = registration.installing;
		tracked?.addEventListener('statechange', onStateChange);
	};

	// `activate` calls `clients.claim()`, so a first install also fires this.
	// Reload only after the user asked, and once.
	const onControllerChange = () => {
		if (!applied || reloaded) return;
		reloaded = true;
		options.reload();
	};

	registration.addEventListener('updatefound', onUpdateFound);
	container.addEventListener('controllerchange', onControllerChange);
	// A worker already installing when the page starts.
	if (registration.installing) onUpdateFound();
	if (registration.waiting) report();

	return {
		applyUpdate() {
			const waiting = registration.waiting;
			if (!waiting) return;
			applied = true;
			waiting.postMessage({ type: 'skip-waiting' });
		},
		stop() {
			stopped = true;
			tracked?.removeEventListener('statechange', onStateChange);
			registration.removeEventListener('updatefound', onUpdateFound);
			container.removeEventListener('controllerchange', onControllerChange);
		}
	};
}
