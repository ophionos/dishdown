/**
 * The list's add field (#118). Enter clears the field at once and queues the
 * text, so the reader can type the next item while an add is in flight; the
 * queue is sent in order, one add at a time.
 */

/** The queue after a submit of `typed`: its trimmed text at the end, or the same queue for empty text. */
export function queueAdd(queue: readonly string[], typed: string): string[] {
	const text = typed.trim();
	return text ? [...queue, text] : [...queue];
}

/** What the field holds after the server refused `sent`: the text comes back to fix, unless the reader typed something new. */
export function fieldAfterRefusal(sent: string, current: string): string {
	return current.trim() === '' ? sent : current;
}
