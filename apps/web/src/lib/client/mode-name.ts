import { BUILTIN_MODES } from '@dishdown/core';

/**
 * The name to show for a suggester mode. The database keeps the shipped
 * English name of a built-in mode (the server never translates); while the
 * reader has not renamed it, the UI language's name for it is shown instead.
 */
export function modeName(mode: { id: string; name: string }, builtinNames: Readonly<Record<string, string>>): string {
	const shipped = BUILTIN_MODES.find((m) => m.id === mode.id);
	if (shipped === undefined || shipped.name !== mode.name) return mode.name;
	return builtinNames[mode.id] ?? mode.name;
}
