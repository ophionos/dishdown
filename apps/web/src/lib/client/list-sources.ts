/**
 * The "from" line under a shopping list item. The server keeps one source per
 * contribution (each planned meal, each recipe added from its page, each typed
 * item), so a recipe planned on two days is two sources. The line names each
 * recipe once, in first-seen order, and "added by hand" once.
 */
export interface SourceLike {
	kind: 'recipe' | 'manual';
	label: string;
}

export function sourceText(sources: readonly SourceLike[], manualLabel: string): string {
	const labels = new Set<string>();
	for (const s of sources) labels.add(s.kind === 'recipe' ? s.label : manualLabel);
	return [...labels].join(' · ');
}
