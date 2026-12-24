/**
 * The DOM side of plan drag and drop (#134): pointer listeners, the floating
 * title, the classes on the source row and the drop target, auto-scroll and
 * the click that follows a drop. The rules are in `plan-drag.ts`.
 *
 * Attributes (styled by the plan page): `data-plan-drag-pending` on a pressed
 * row, `data-plan-drag-source` on the dragged row, `data-plan-drop-target` on
 * the slot or queue under the pointer. Not classes: Svelte rewrites the whole
 * `class` of its elements when a value in it changes. The floating title, made
 * here, has the class `plan-drag-ghost`.
 */
import type { Attachment } from 'svelte/attachments';
import type { PlanEntryView } from '#lib/plan-types.ts';
import { entryTitle } from '#lib/client/plan-view.ts';
import {
	dragStep,
	dropOp,
	dropTargetOf,
	edgeScroll,
	EDITOR_ATTRIBUTE,
	IDLE,
	NO_DRAG_SELECTOR,
	TOUCH_HOLD_MS,
	type DragInput,
	type DragState,
	type DropTarget,
	type MoveEntryOp
} from './plan-drag.ts';

export type PlanDragAttach = (entry: () => PlanEntryView, busy: () => boolean) => Attachment<HTMLElement>;

/** One controller per page: at most one drag at a time. `ondrop` sends the op. */
export function createPlanDrag(ondrop: (op: MoveEntryOp) => void): PlanDragAttach {
	let state: DragState = IDLE;
	let source: HTMLElement | null = null;
	/** The meal title of the pressed row, for the floating copy. */
	let title = '';
	let ghost: HTMLElement | null = null;
	let zone: Element | null = null;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let frame = 0;
	let bottomInset = 0;

	/** Steps the machine and updates the page; the new state. */
	function apply(input: DragInput): DragState {
		const before = state;
		const { state: next, op } = dragStep(state, input);
		state = next;
		if (before.phase !== 'dragging' && next.phase === 'dragging') begin();
		if (next.phase === 'dragging') render();
		if (before.phase !== 'idle' && next.phase === 'idle') end(before.phase === 'dragging');
		if (op) ondrop(op);
		return next;
	}

	/** The drop area at a point; keeps its element for the outline. */
	function targetAt(x: number, y: number): DropTarget | null {
		const hit = document.elementFromPoint(x, y)?.closest('[data-plan-drop]') ?? null;
		const target = dropTargetOf(hit);
		setZone(target !== null && state.phase !== 'idle' && dropOp(state.entry, target) !== null ? hit : null);
		return target;
	}

	function setZone(next: Element | null): void {
		if (next === zone) return;
		zone?.removeAttribute('data-plan-drop-target');
		next?.setAttribute('data-plan-drop-target', '');
		zone = next;
	}

	function begin(): void {
		if (state.phase !== 'dragging' || source === null) return;
		clearTimeout(timer);
		source.setAttribute('data-plan-drag-source', '');
		try {
			source.setPointerCapture(state.pointerId);
		} catch {
			// The pointer is already gone; the next event ends the drag.
		}
		bottomInset = navSpace();
		ghost = document.createElement('div');
		ghost.className = 'plan-drag-ghost';
		ghost.setAttribute('aria-hidden', 'true');
		ghost.textContent = title;
		const lang = source.querySelector('[lang]')?.getAttribute('lang');
		if (lang) ghost.lang = lang;
		document.body.append(ghost);
		frame = requestAnimationFrame(scrollFrame);
	}

	function render(): void {
		if (state.phase !== 'dragging' || ghost === null) return;
		// Touch: above the finger, so the finger does not hide it.
		const dx = state.touch ? -24 : 14;
		const dy = state.touch ? -56 : 14;
		ghost.style.transform = `translate(${Math.round(state.x + dx)}px, ${Math.round(state.y + dy)}px)`;
	}

	function end(dropped: boolean): void {
		clearTimeout(timer);
		cancelAnimationFrame(frame);
		frame = 0;
		setZone(null);
		ghost?.remove();
		ghost = null;
		source?.removeAttribute('data-plan-drag-pending');
		source?.removeAttribute('data-plan-drag-source');
		source = null;
		unlisten();
		if (dropped) swallowClick();
	}

	function scrollFrame(): void {
		if (state.phase !== 'dragging') return;
		const dy = edgeScroll(state.y, window.innerHeight, bottomInset);
		if (dy !== 0) {
			window.scrollBy(0, dy);
			// The page moved under the pointer: find the target again.
			const { pointerId, x, y } = state;
			apply({ type: 'move', pointerId, x, y, time: performance.now(), target: targetAt(x, y) });
		}
		if (state.phase === 'dragging') frame = requestAnimationFrame(scrollFrame);
	}

	const onMove = (event: PointerEvent) => {
		if (state.phase === 'idle' || event.pointerId !== state.pointerId) return;
		const { clientX: x, clientY: y } = event;
		apply({ type: 'move', pointerId: event.pointerId, x, y, time: event.timeStamp, target: targetAt(x, y) });
	};

	const onUp = (event: PointerEvent) => {
		if (state.phase === 'idle' || event.pointerId !== state.pointerId) return;
		const target = state.phase === 'dragging' ? targetAt(event.clientX, event.clientY) : null;
		apply({ type: 'up', pointerId: event.pointerId, target });
	};

	const onCancel = (event: PointerEvent) => {
		if (state.phase !== 'idle') apply({ type: 'cancel', pointerId: event.pointerId });
	};

	// Capture: runs before the page's own Escape handler, which then sees defaultPrevented.
	const onKey = (event: KeyboardEvent) => {
		if (event.key !== 'Escape' || state.phase === 'idle') return;
		if (state.phase === 'dragging') event.preventDefault();
		apply({ type: 'escape' });
	};

	const onBlur = () => {
		if (state.phase !== 'idle') apply({ type: 'escape' });
	};

	function listen(): void {
		window.addEventListener('pointermove', onMove);
		window.addEventListener('pointerup', onUp);
		window.addEventListener('pointercancel', onCancel);
		window.addEventListener('keydown', onKey, { capture: true });
		window.addEventListener('blur', onBlur);
	}

	function unlisten(): void {
		window.removeEventListener('pointermove', onMove);
		window.removeEventListener('pointerup', onUp);
		window.removeEventListener('pointercancel', onCancel);
		window.removeEventListener('keydown', onKey, { capture: true });
		window.removeEventListener('blur', onBlur);
	}

	return (getEntry, getBusy) => (node) => {
		const onDown = (event: PointerEvent) => {
			if (!event.isPrimary || state.phase !== 'idle') return;
			const at = event.target instanceof Element ? event.target : null;
			const control = at?.closest(NO_DRAG_SELECTOR);
			const editor = at?.closest(`[${EDITOR_ATTRIBUTE}]`);
			const entry = getEntry();
			const pressed = apply({
				type: 'down',
				entry: { id: entry.id, date: entry.date, mealTypeId: entry.mealTypeId },
				pointerId: event.pointerId,
				pointerType: event.pointerType,
				button: event.button,
				x: event.clientX,
				y: event.clientY,
				time: event.timeStamp,
				interactive: control != null && node.contains(control),
				inEditor: editor != null && node.contains(editor),
				busy: getBusy()
			});
			if (pressed.phase !== 'pending') return;
			source = node;
			title = entryTitle(entry);
			node.setAttribute('data-plan-drag-pending', '');
			listen();
			if (pressed.touch) {
				const { pointerId, startX, startY } = pressed;
				timer = setTimeout(() => {
					if (apply({ type: 'tick', time: performance.now() }).phase === 'dragging') {
						apply({ type: 'move', pointerId, x: startX, y: startY, time: performance.now(), target: targetAt(startX, startY) });
					}
				}, TOUCH_HOLD_MS);
			}
		};

		// Only during a drag: before it, a touch scrolls and a long press opens the menu as usual.
		const onTouchMove = (event: TouchEvent) => {
			if (state.phase === 'dragging' && source === node && event.cancelable) event.preventDefault();
		};
		const onContextMenu = (event: Event) => {
			if (state.phase === 'dragging' && source === node) event.preventDefault();
		};

		node.addEventListener('pointerdown', onDown);
		node.addEventListener('touchmove', onTouchMove, { passive: false });
		node.addEventListener('contextmenu', onContextMenu);
		return () => {
			node.removeEventListener('pointerdown', onDown);
			node.removeEventListener('touchmove', onTouchMove);
			node.removeEventListener('contextmenu', onContextMenu);
			// The row left the page (a change from another device): the drag ends.
			if (source === node) apply({ type: 'escape' });
		};
	};
}

/** The height of the bottom bar (`--nav-space`), in pixels. */
function navSpace(): number {
	const probe = document.createElement('div');
	probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;height:var(--nav-space, 0px)';
	document.body.append(probe);
	const height = probe.getBoundingClientRect().height;
	probe.remove();
	return height;
}

/** The click that follows a drop must not open a link in the row. */
function swallowClick(): void {
	const stop = (event: MouseEvent) => {
		event.preventDefault();
		event.stopPropagation();
	};
	window.addEventListener('click', stop, { capture: true, once: true });
	setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 0);
}
