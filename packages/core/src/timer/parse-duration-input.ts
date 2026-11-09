// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Parses a Start-timer duration field: tries the strict mm:ss / bare-minutes
 * format first (parseTimeInput), then falls back to the same natural-language
 * duration matcher used for inline recipe text ("1 hour 30 min", "90 seconds",
 * "1 hora e 30 minutos"), so users can type either a stopwatch-style value or a
 * spoken-style phrase.
 */
import { DURATION_RE, matchToSeconds } from "./duration-detect";
import { parseTimeInput } from "./time-format";

export function parseDurationInput(raw: string, rangeDefault: "min" | "max"): number | null {
	const direct = parseTimeInput(raw);
	if (direct !== null) return direct;

	// Dishdown: a private copy of the pattern instead of resetting the shared
	// one's lastIndex, so two callers cannot interfere.
	const match = new RegExp(DURATION_RE.source, DURATION_RE.flags).exec(raw);
	if (!match) return null;

	const seconds = matchToSeconds(match, rangeDefault);
	return seconds > 0 ? seconds : null;
}
