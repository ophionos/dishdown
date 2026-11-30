import { describe, expect, it, vi } from 'vitest';
import { watchUpdate, type UpdateContainer, type UpdateRegistration, type UpdateWorker } from './sw-update.ts';

class FakeWorker extends EventTarget implements UpdateWorker {
	state = 'installing';
	posted: unknown[] = [];
	postMessage(message: unknown): void {
		this.posted.push(message);
	}
}

class FakeRegistration extends EventTarget implements UpdateRegistration {
	waiting: FakeWorker | null = null;
	installing: FakeWorker | null = null;
}

class FakeContainer extends EventTarget implements UpdateContainer {
	controller: object | null = null;
}

function setup(opts: { controller: boolean; waiting?: boolean }) {
	const registration = new FakeRegistration();
	const container = new FakeContainer();
	if (opts.controller) container.controller = {};
	if (opts.waiting) {
		registration.waiting = new FakeWorker();
		registration.waiting.state = 'installed';
	}
	const reload = vi.fn();
	const onWaiting = vi.fn();
	const watch = watchUpdate(registration, container, { reload, onWaiting });
	return { registration, container, reload, onWaiting, watch };
}

function install(registration: FakeRegistration): FakeWorker {
	const worker = new FakeWorker();
	registration.installing = worker;
	registration.dispatchEvent(new Event('updatefound'));
	worker.state = 'installed';
	registration.waiting = worker;
	worker.dispatchEvent(new Event('statechange'));
	return worker;
}

describe('watchUpdate', () => {
	it('reports a waiting worker when the page has a controller', () => {
		const { onWaiting } = setup({ controller: true, waiting: true });
		expect(onWaiting).toHaveBeenCalledTimes(1);
	});

	it('reports nothing for a waiting worker without a controller', () => {
		const { onWaiting } = setup({ controller: false, waiting: true });
		expect(onWaiting).not.toHaveBeenCalled();
	});

	it('reports nothing when there is no waiting worker', () => {
		const { onWaiting } = setup({ controller: true });
		expect(onWaiting).not.toHaveBeenCalled();
	});

	it('reports a worker that reaches installed later, with a controller', () => {
		const { registration, onWaiting } = setup({ controller: true });
		install(registration);
		expect(onWaiting).toHaveBeenCalledTimes(1);
	});

	it('reports nothing for a first install (no controller)', () => {
		const { registration, onWaiting } = setup({ controller: false });
		install(registration);
		expect(onWaiting).not.toHaveBeenCalled();
	});

	it('ignores state changes other than installed', () => {
		const { registration, onWaiting } = setup({ controller: true });
		const worker = new FakeWorker();
		registration.installing = worker;
		registration.dispatchEvent(new Event('updatefound'));
		worker.state = 'activating';
		worker.dispatchEvent(new Event('statechange'));
		expect(onWaiting).not.toHaveBeenCalled();
	});

	it('does not reload on controllerchange before applyUpdate', () => {
		const { container, reload } = setup({ controller: false });
		container.dispatchEvent(new Event('controllerchange'));
		expect(reload).not.toHaveBeenCalled();
	});

	it('applyUpdate posts skip-waiting, then reloads once on controllerchange', () => {
		const { registration, container, reload, watch } = setup({ controller: true, waiting: true });
		watch.applyUpdate();
		expect(registration.waiting!.posted).toEqual([{ type: 'skip-waiting' }]);
		expect(reload).not.toHaveBeenCalled();
		container.dispatchEvent(new Event('controllerchange'));
		expect(reload).toHaveBeenCalledTimes(1);
		container.dispatchEvent(new Event('controllerchange'));
		expect(reload).toHaveBeenCalledTimes(1);
	});

	it('applyUpdate with no waiting worker does nothing', () => {
		const { container, reload, watch } = setup({ controller: true });
		watch.applyUpdate();
		container.dispatchEvent(new Event('controllerchange'));
		expect(reload).not.toHaveBeenCalled();
	});

	it('stop removes the listeners', () => {
		const { registration, container, reload, onWaiting, watch } = setup({ controller: true, waiting: true });
		watch.applyUpdate();
		watch.stop();
		container.dispatchEvent(new Event('controllerchange'));
		expect(reload).not.toHaveBeenCalled();
		onWaiting.mockClear();
		install(registration);
		expect(onWaiting).not.toHaveBeenCalled();
	});
});
