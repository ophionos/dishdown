/**
 * The "from" line under a shopping list item. The server keeps one source per
 * contribution (each planned meal, each recipe added from its page, each typed
 * item), so a recipe planned on two days is two sources. The line names each
 * recipe once, in first-seen order, and "added by hand" once.
 */
export interface SourceLike {
	kind: 'recipe' | 'manual';
	label: string;
	/** The note's path, on a recipe source. */
	path?: string;
}

/** A name in the "from" line; `href` is the recipe page, or null when there is none to open. */
export interface SourcePart {
	label: string;
	href: string | null;
}

function recipeHref(path: string | undefined, slugs: Readonly<Record<string, string>>): string | null {
	if (path === undefined) return null;
	const slug = Object.hasOwn(slugs, path) ? slugs[path] : undefined;
	return slug ? `/recipes/${slug}` : null;
}

/**
 * The parts of the "from" line. A recipe links
 * when a source of that label has a slug (the note is in the index).
 */
export function sourceParts(
	sources: readonly SourceLike[],
	manualLabel: string,
	slugs: Readonly<Record<string, string>>
): SourcePart[] {
	const parts = new Map<string, SourcePart>();
	for (const s of sources) {
		if (s.kind !== 'recipe') {
			if (!parts.has('manual:')) parts.set('manual:', { label: manualLabel, href: null });
			continue;
		}
		const key = `recipe:${s.label}`;
		const part = parts.get(key);
		if (!part) parts.set(key, { label: s.label, href: recipeHref(s.path, slugs) });
		else if (part.href === null) part.href = recipeHref(s.path, slugs);
	}
	return [...parts.values()];
}

/** The link of a "By recipe" group heading: the first source with that name that has a slug. */
export function groupHref(
	name: string,
	items: readonly { sources: readonly SourceLike[] }[],
	slugs: Readonly<Record<string, string>>
): string | null {
	if (name === '') return null;
	for (const item of items) {
		for (const s of item.sources) {
			if (s.kind !== 'recipe' || s.label !== name) continue;
			const href = recipeHref(s.path, slugs);
			if (href) return href;
		}
	}
	return null;
}
