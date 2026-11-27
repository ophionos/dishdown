import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { closeOnShutdown } from './app-state.ts';

describe('closeOnShutdown', () => {
	it('closes the state once, on the first sveltekit:shutdown event', () => {
		const target = new EventEmitter();
		let closed = 0;
		closeOnShutdown({ close: () => void closed++ }, target);
		expect(closed).toBe(0);
		target.emit('sveltekit:shutdown', 'SIGTERM');
		target.emit('sveltekit:shutdown', 'SIGINT');
		expect(closed).toBe(1);
	});

	it('ignores other events', () => {
		const target = new EventEmitter();
		let closed = 0;
		closeOnShutdown({ close: () => void closed++ }, target);
		target.emit('SIGTERM');
		expect(closed).toBe(0);
	});
});
