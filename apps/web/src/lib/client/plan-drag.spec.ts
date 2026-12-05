import { describe, expect, it } from 'vitest';
import {
	dragStep,
	dropOp,
	dropTargetOf,
	edgeScroll,
	EDGE_PX,
	IDLE,
	MOUSE_START_PX,
	parseDropTarget,
	QUEUE_DROP,
	slotDropValue,
	TOUCH_HOLD_MS,
	TOUCH_SLOP_PX,
	type DragEntry,
	type DragInput,
	type DragState,
	type DropTarget
} from './plan-drag.ts';

const planned: DragEntry = { id: 7, date: '2026-11-30', mealTypeId: 1 };
const queued: DragEntry = { id: 8, date: null, mealTypeId: 2 };

const dinnerTue: DropTarget = { kind: 'slot', date: '2026-12-01', mealTypeId: 2 };
const queue: DropTarget = { kind: 'queue' };

function down(over: Partial<Extract<DragInput, { type: 'down' }>> = {}): DragInput {
	return {
		type: 'down',
		entry: planned,
		pointerId: 1,
		pointerType: 'mouse',
		button: 0,
		x: 100,
		y: 100,
		time: 1000,
		interactive: false,
		inEditor: false,
		busy: false,
		...over
	};
}

function move(x: number, y: number, time: number, target: DropTarget | null = null, pointerId = 1): DragInput {
	return { type: 'move', pointerId, x, y, time, target };
}

function up(target: DropTarget | null, pointerId = 1): DragInput {
	return { type: 'up', pointerId, target };
}

/** Runs the inputs from idle; the last step. */
function run(...inputs: DragInput[]): { state: DragState; op: ReturnType<typeof dragStep>['op'] } {
	let state: DragState = IDLE;
	let op: ReturnType<typeof dragStep>['op'] = null;
	for (const input of inputs) ({ state, op } = dragStep(state, input));
	return { state, op };
}

describe('dragStep: mouse and pen', () => {
	it('stays pending before a move of the threshold', () => {
		const { state } = run(down(), move(100 + MOUSE_START_PX - 1, 100, 1050));
		expect(state.phase).toBe('pending');
	});

	it('starts a drag after a move of the threshold', () => {
		const { state } = run(down(), move(100, 100 + MOUSE_START_PX, 1050, dinnerTue));
		expect(state).toMatchObject({ phase: 'dragging', target: dinnerTue });
	});

	it('uses 6 px', () => {
		expect(MOUSE_START_PX).toBe(6);
	});

	it('starts for a pen too', () => {
		const { state } = run(down({ pointerType: 'pen' }), move(110, 100, 1020));
		expect(state.phase).toBe('dragging');
	});

	it('gives moveEntry with the date and meal type of the slot it drops on', () => {
		const { state, op } = run(down(), move(120, 100, 1050), move(200, 300, 1100, dinnerTue), up(dinnerTue));
		expect(state).toEqual(IDLE);
		expect(op).toEqual({ op: 'moveEntry', id: 7, date: '2026-12-01', mealTypeId: 2 });
	});

	it('does not start with another button than the primary', () => {
		const { state } = run(down({ button: 2 }), move(150, 100, 1050));
		expect(state).toEqual(IDLE);
	});

	it('is a click, not a drop, when released while pending', () => {
		const { state, op } = run(down(), move(102, 100, 1010), up(dinnerTue));
		expect(state).toEqual(IDLE);
		expect(op).toBeNull();
	});

	it('ignores another pointer', () => {
		const { state } = run(down(), move(150, 100, 1050, null, 2));
		expect(state.phase).toBe('pending');
	});

	it('does not start a second drag while one is under way', () => {
		const first = run(down(), move(150, 100, 1050));
		const { state } = dragStep(first.state, down({ pointerId: 2, entry: queued }));
		expect(state).toBe(first.state);
	});
});

describe('dragStep: touch', () => {
	it('cancels on a move of 10 px before the long press, so the page scrolls', () => {
		const { state } = run(down({ pointerType: 'touch' }), move(100, 110, 1200));
		expect(state).toEqual(IDLE);
	});

	it('does not start on a move of the mouse threshold', () => {
		const { state } = run(down({ pointerType: 'touch' }), move(100 + MOUSE_START_PX, 100, 1100));
		expect(state.phase).toBe('pending');
	});

	it('starts a drag after a still press of 400 ms', () => {
		expect(TOUCH_HOLD_MS).toBe(400);
		expect(TOUCH_SLOP_PX).toBe(8);
		const { state } = run(down({ pointerType: 'touch' }), move(102, 103, 1200), { type: 'tick', time: 1400 });
		expect(state).toMatchObject({ phase: 'dragging', entry: planned, target: null });
	});

	it('waits for the full press', () => {
		const { state } = run(down({ pointerType: 'touch' }), { type: 'tick', time: 1399 });
		expect(state.phase).toBe('pending');
	});

	it('starts on a move that comes after the press time when the tick was late', () => {
		const { state } = run(down({ pointerType: 'touch' }), move(101, 100, 1450, queue));
		expect(state).toMatchObject({ phase: 'dragging', target: queue });
	});

	it('keeps the meal type and sets no date on a drop on the queue', () => {
		const { op } = run(
			down({ pointerType: 'touch' }),
			{ type: 'tick', time: 1400 },
			move(100, 600, 1500, queue),
			up(queue)
		);
		expect(op).toEqual({ op: 'moveEntry', id: 7, date: null, mealTypeId: 1 });
	});

	it('ignores a tick for a mouse press', () => {
		const { state } = run(down(), { type: 'tick', time: 5000 });
		expect(state.phase).toBe('pending');
	});
});

describe('dragStep: no start', () => {
	it('from an interactive target', () => {
		expect(run(down({ interactive: true })).state).toEqual(IDLE);
	});

	it('inside an open editor', () => {
		expect(run(down({ inEditor: true })).state).toEqual(IDLE);
	});

	it('while a change is saving', () => {
		expect(run(down({ busy: true })).state).toEqual(IDLE);
	});
});

describe('dragStep: drops that do nothing', () => {
	it('on the slot the meal is in', () => {
		const here: DropTarget = { kind: 'slot', date: '2026-11-30', mealTypeId: 1 };
		const { state, op } = run(down(), move(150, 100, 1050, here), up(here));
		expect(state).toEqual(IDLE);
		expect(op).toBeNull();
	});

	it('outside any target', () => {
		const { state, op } = run(down(), move(150, 100, 1050, dinnerTue), up(null));
		expect(state).toEqual(IDLE);
		expect(op).toBeNull();
	});

	it('after Escape', () => {
		const dragging = run(down(), move(150, 100, 1050, dinnerTue));
		const { state, op } = dragStep(dragging.state, { type: 'escape' });
		expect(state).toEqual(IDLE);
		expect(op).toBeNull();
		// The release that follows is no drop.
		expect(dragStep(state, up(dinnerTue)).op).toBeNull();
	});

	it('after a pointer cancel', () => {
		const dragging = run(down(), move(150, 100, 1050, dinnerTue));
		const { state, op } = dragStep(dragging.state, { type: 'cancel', pointerId: 1 });
		expect(state).toEqual(IDLE);
		expect(op).toBeNull();
	});
});

describe('dropOp', () => {
	it('moves a queued meal to a slot', () => {
		expect(dropOp(queued, dinnerTue)).toEqual({ op: 'moveEntry', id: 8, date: '2026-12-01', mealTypeId: 2 });
	});

	it('does nothing for a queued meal dropped on the queue', () => {
		expect(dropOp(queued, queue)).toBeNull();
	});

	it('moves to another meal type on the same day', () => {
		expect(dropOp(planned, { kind: 'slot', date: '2026-11-30', mealTypeId: 2 })).toEqual({
			op: 'moveEntry',
			id: 7,
			date: '2026-11-30',
			mealTypeId: 2
		});
	});
});

describe('parseDropTarget', () => {
	it('reads a slot', () => {
		expect(parseDropTarget('2026-12-01|2')).toEqual(dinnerTue);
	});

	it('reads the queue', () => {
		expect(parseDropTarget('queue')).toEqual(queue);
	});

	it('reads what slotDropValue and QUEUE_DROP write', () => {
		expect(parseDropTarget(slotDropValue('2026-12-01', 2))).toEqual(dinnerTue);
		expect(parseDropTarget(QUEUE_DROP)).toEqual(queue);
	});

	it.each([
		['no separator', '2026-12-01:2'],
		['a non-numeric id', '2026-12-01|x'],
		['a zero id', '2026-12-01|0'],
		['a fractional id', '2026-12-01|1.5'],
		['an empty id', '2026-12-01|'],
		['a bad date', '2026-02-30|2'],
		['not a date', 'monday|2'],
		['too many parts', '2026-12-01|2|3'],
		['empty', ''],
		['missing', null]
	])('gives no target for %s', (_name, value) => {
		expect(parseDropTarget(value)).toBeNull();
	});
});

describe('dropTargetOf', () => {
	function el(attr: string | null): { closest(selector: string): { getAttribute(name: string): string | null } | null } {
		return {
			closest: (selector) =>
				selector === '[data-plan-drop]' && attr !== null
					? { getAttribute: (name) => (name === 'data-plan-drop' ? attr : null) }
					: null
		};
	}

	it('reads the nearest drop attribute', () => {
		expect(dropTargetOf(el('queue'))).toEqual(queue);
	});

	it('gives no target outside a drop area or without an element', () => {
		expect(dropTargetOf(el(null))).toBeNull();
		expect(dropTargetOf(null)).toBeNull();
	});
});

describe('edgeScroll', () => {
	it('does not scroll in the middle', () => {
		expect(edgeScroll(400, 800, 0)).toBe(0);
	});

	it('scrolls up near the top and down near the bottom', () => {
		expect(edgeScroll(5, 800, 0)).toBeLessThan(0);
		expect(edgeScroll(795, 800, 0)).toBeGreaterThan(0);
	});

	it('scrolls faster nearer the edge', () => {
		expect(edgeScroll(790, 800, 0)).toBeGreaterThan(edgeScroll(800 - EDGE_PX + 5, 800, 0));
	});

	it('measures the bottom edge above the bottom bar', () => {
		// A bottom bar of 60 px: the edge zone ends at 740.
		expect(edgeScroll(720, 800, 60)).toBeGreaterThan(0);
		expect(edgeScroll(720, 800, 0)).toBe(0);
	});
});
