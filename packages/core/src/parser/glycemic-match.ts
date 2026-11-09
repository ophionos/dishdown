// Adapted from obsidian-recipebox (AdamArcane/obsidian-recipebox), GPL-3.0-or-later. Modified for Dishdown.
/**
 * Tests an ingredient name against a pre-compiled set of high-GI patterns
 * produced by glycemic-dictionary.ts.
 */
import type { CompiledPattern } from "./glycemic-dictionary";

export function isHighGi(name: string, patterns: CompiledPattern[]): boolean {
	return patterns.some((cp) => cp.pattern.test(name));
}
