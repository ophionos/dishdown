/**
 * Drag and drop of plan meals (#134): the state machine, without the DOM.
 * One code path for mouse, pen and touch (Pointer Events). The page wires it
 * in `plan-drag-dom.ts`; the editor's move form stays for the keyboard and
 * screen readers.
 */
import { isPlanDate } from '@dishdown/core';
import type { PlanOp } from '#lib/plan-types.ts';

/** Mouse and pen: a drag starts after a move of this many pixels. */
export const MOUSE_START_PX = 6;
/** Touch: a drag starts after a press of this many milliseconds… */
export const TOUCH_HOLD_MS = 400;
/** …that moved less than this many pixels; a larger move before then is a scroll. */
export const TOUCH_SLOP_PX = 8;
/** The window scrolls while the pointer is this near its top or bottom edge. */
export const EDGE_PX = 48;
/** The fastest scroll at an edge, in pixels per frame. */
export const EDGE_SCROLL_MAX_PX = 16;

/** The value of `data-plan-drop` on the queue panel. */
export const QUEUE_DROP = 'queue';
/** A press on one of these never starts a drag. */
export const NO_DRAG_SELECTOR = 'button, a, input, select, textarea, label';
/** The attribute of an open editor: a press inside it never starts a drag. */
export const EDITOR_ATTRIBUTE = 'data-plan-editor';

export type MoveEntryOp = Extract<PlanOp, { op: 'moveEntry' }>;

/** Where a meal can be dropped: a meal type slot of a day, or the queue. */
export type DropTarget = { kind: 'slot'; date: string; mealTypeId: number } | { kind: 'queue' };

/** The meal being dragged, with its place now. */
export interface DragEntry {
	id: number;
	date: string | null;
	mealTypeId: number | null;
}

export type DragInput =
	| {
			type: 'down';
			entry: DragEntry;
			pointerId: number;
			/** `PointerEvent.pointerType`: 'mouse', 'pen' or 'touch'. */
			pointerType: string;
			button: number;
			x: number;
			y: number;
			time: number;
			/** The press is on a button, link or form control. */
			interactive: boolean;
			/** The press is inside an open editor. */
			inEditor: boolean;
			/** A change is saving. */
			busy: boolean;
	  }
	| { type: 'move'; pointerId: number; x: number; y: number; time: number; target: DropTarget | null }
	| { type: 'up'; pointerId: number; target: DropTarget | null }
	| { type: 'cancel'; pointerId: number }
	/** The long-press timer of a touch. */
	| { type: 'tick'; time: number }
	| { type: 'escape' };

export type DragState =
	| { phase: 'idle' }
	| {
			phase: 'pending';
			entry: DragEntry;
			pointerId: number;
			touch: boolean;
			startX: number;
			startY: number;
			startTime: number;
	  }
	| {
			phase: 'dragging';
			entry: DragEntry;
			pointerId: number;
			touch: boolean;
			x: number;
			y: number;
			target: DropTarget | null;
	  };

export const IDLE: DragState = { phase: 'idle' };

export interface DragStep {
	state: DragState;
	/** Set on a drop that changes the meal's place: the op to send. */
	op: MoveEntryOp | null;
}

function same(state: DragState): DragStep {
	return { state, op: null };
}

function idle(): DragStep {
	return { state: IDLE, op: null };
}

/** The next state after `input`. */
export function dragStep(state: DragState, input: DragInput): DragStep {
	switch (input.type) {
		case 'down': {
			if (state.phase !== 'idle') return same(state);
			if (input.button !== 0 || input.interactive || input.inEditor || input.busy) return same(state);
			return same({
				phase: 'pending',
				entry: input.entry,
				pointerId: input.pointerId,
				touch: input.pointerType === 'touch',
				startX: input.x,
				startY: input.y,
				startTime: input.time
			});
		}
		case 'move': {
			if (state.phase === 'idle' || input.pointerId !== state.pointerId) return same(state);
			if (state.phase === 'dragging') return same({ ...state, x: input.x, y: input.y, target: input.target });
			const distance = Math.hypot(input.x - state.startX, input.y - state.startY);
			if (state.touch) {
				// The press time has passed (the timer was late): the press counts.
				if (input.time - state.startTime >= TOUCH_HOLD_MS) return same(start(state, input.x, input.y, input.target));
				// A move before the press time is a scroll.
				return distance >= TOUCH_SLOP_PX ? idle() : same(state);
			}
			return distance >= MOUSE_START_PX ? same(start(state, input.x, input.y, input.target)) : same(state);
		}
		case 'tick': {
			if (state.phase !== 'pending' || !state.touch) return same(state);
			if (input.time - state.startTime < TOUCH_HOLD_MS) return same(state);
			return same(start(state, state.startX, state.startY, null));
		}
		case 'up': {
			if (state.phase === 'idle' || input.pointerId !== state.pointerId) return same(state);
			if (state.phase === 'pending') return idle();
			return { state: IDLE, op: input.target === null ? null : dropOp(state.entry, input.target) };
		}
		case 'cancel':
			if (state.phase === 'idle' || input.pointerId !== state.pointerId) return same(state);
			return idle();
		case 'escape':
			return idle();
	}
}

function start(state: Extract<DragState, { phase: 'pending' }>, x: number, y: number, target: DropTarget | null): DragState {
	return { phase: 'dragging', entry: state.entry, pointerId: state.pointerId, touch: state.touch, x, y, target };
}

/**
 * The op for a drop of `entry` on `target`, or null when the meal is already
 * there. A drop on the queue keeps the meal type, as "To queue" does.
 */
export function dropOp(entry: DragEntry, target: DropTarget): MoveEntryOp | null {
	if (target.kind === 'queue') {
		if (entry.date === null) return null;
		return { op: 'moveEntry', id: entry.id, date: null, mealTypeId: entry.mealTypeId };
	}
	if (entry.date === target.date && entry.mealTypeId === target.mealTypeId) return null;
	return { op: 'moveEntry', id: entry.id, date: target.date, mealTypeId: target.mealTypeId };
}

/** The value of `data-plan-drop` on a meal type slot. */
export function slotDropValue(date: string, mealTypeId: number): string {
	return `${date}|${mealTypeId}`;
}

/** Reads a `data-plan-drop` value: `"<date>|<mealTypeId>"` or `"queue"`; null for anything else. */
export function parseDropTarget(value: string | null | undefined): DropTarget | null {
	if (value === QUEUE_DROP) return { kind: 'queue' };
	if (!value) return null;
	const parts = value.split('|');
	if (parts.length !== 2) return null;
	const [date, id] = parts;
	if (!isPlanDate(date) || !/^[1-9]\d*$/.test(id)) return null;
	const mealTypeId = Number(id);
	return Number.isSafeInteger(mealTypeId) ? { kind: 'slot', date, mealTypeId } : null;
}

interface Closest {
	closest(selector: string): { getAttribute(name: string): string | null } | null;
}

/** The drop target at an element (from `document.elementFromPoint`), or null. */
export function dropTargetOf(element: Closest | null): DropTarget | null {
	return parseDropTarget(element?.closest('[data-plan-drop]')?.getAttribute('data-plan-drop'));
}

/**
 * The scroll for one frame at pointer height `y`: negative near the top,
 * positive near the bottom, faster nearer the edge. `bottomInset` is the
 * height of the bottom bar (`--nav-space`), so the bottom edge sits above it.
 */
export function edgeScroll(y: number, viewportHeight: number, bottomInset: number): number {
	const speed = (depth: number) => Math.ceil(EDGE_SCROLL_MAX_PX * Math.min(1, depth / EDGE_PX));
	if (y < EDGE_PX) return -speed(EDGE_PX - y);
	const bottomZone = viewportHeight - bottomInset - EDGE_PX;
	if (y > bottomZone) return speed(y - bottomZone);
	return 0;
}
