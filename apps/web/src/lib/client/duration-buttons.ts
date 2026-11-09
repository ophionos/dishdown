/**
 * Turns the server's duration marks into timer buttons, and builds the timer
 * label from the step text. Pure string functions, used during SSR and in
 * the browser.
 *
 * The server (markdown.ts) wraps each duration phrase, found with core's
 * findDurations, as
 * `<span class="dd-duration" data-min-seconds="900" data-max-seconds="1200">15 a 20 minutos</span>`.
 * A span is not keyboard operable, so the page renders a real
 * `<button type="button">` in its place. The phrase is escaped text with no
 * nested tags, so one exact pattern matches it.
 */

const DURATION_SPAN_RE =
	/<span class="dd-duration" data-min-seconds="(\d+)" data-max-seconds="(\d+)">([^<]*)<\/span>/g;

/**
 * The plugin's `timerRangeDefault` is "max": "15 a 20 minutos" starts a
 * 20-minute timer.
 */
export const RANGE_DEFAULT: 'min' | 'max' = 'max';

/** Replaces every server duration span in `html` with a timer button. Other HTML is unchanged. */
export function durationSpansToButtons(html: string, actionLabel = 'Start a timer for'): string {
	return html.replace(
		DURATION_SPAN_RE,
		(_m, min: string, max: string, text: string) =>
			`<button type="button" class="dd-duration" data-min-seconds="${min}" data-max-seconds="${max}">` +
			`<span class="visually-hidden">${actionLabel} </span>${text}</button>`
	);
}

/** Seconds for a button's data attributes, by RANGE_DEFAULT. Null when the attributes are missing or zero. */
export function secondsFromDataset(
	dataset: { minSeconds?: string; maxSeconds?: string },
	rangeDefault: 'min' | 'max' = RANGE_DEFAULT
): number | null {
	const min = Number(dataset.minSeconds);
	const max = Number(dataset.maxSeconds);
	const pick = rangeDefault === 'max' ? max : min;
	const value = Number.isFinite(pick) && pick > 0 ? pick : Number.isFinite(max) && max > 0 ? max : NaN;
	return Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * A short label for a timer: the step text around the duration phrase,
 * whitespace collapsed (CR, LF and tabs too), at most `max` characters, cut
 * at a word boundary with an ellipsis.
 */
export function stepSnippet(stepText: string, phrase: string, max = 48): string {
	const text = stepText.replace(/\s+/g, ' ').trim();
	const p = phrase.replace(/\s+/g, ' ').trim();
	if (text.length <= max) return text || p;
	const at = p ? text.indexOf(p) : -1;
	if (at < 0) return cutEnd(text, max);
	// Keep the phrase and as much text before it as fits, starting at a word.
	let end = Math.min(text.length, at + p.length);
	// Keep closing punctuation ("5 minutos.") instead of an ellipsis for one character.
	const trailing = /^[.,;:!?)]{1,2}$/.exec(text.slice(end));
	if (trailing) end = text.length;
	let start = Math.max(0, end - max);
	if (start > 0) {
		const space = text.indexOf(' ', start);
		start = space >= 0 && space < at ? space + 1 : start;
	}
	const head = start > 0 ? '…' : '';
	const tail = end < text.length ? '…' : '';
	return head + text.slice(start, end) + tail;
}

function cutEnd(text: string, max: number): string {
	const slice = text.slice(0, max);
	const space = slice.lastIndexOf(' ');
	return (space > max / 2 ? slice.slice(0, space) : slice) + '…';
}
