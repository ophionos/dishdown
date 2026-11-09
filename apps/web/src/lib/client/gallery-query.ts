/**
 * The gallery's search, tag, folder and sort state in the URL query
 * (`?q=&tag=&folder=&sort=`), so a reload or a shared link keeps it. Pure.
 */
import {
	DEFAULT_GALLERY_STATE,
	type GalleryFilterState,
	type GallerySortDirection,
	type GallerySortField
} from '@dishdown/core';

export interface SortOption {
	id: string;
	label: string;
	field: GallerySortField;
	direction: GallerySortDirection;
}

/** The sort choices of the gallery's select. The first is the default. */
export const SORT_OPTIONS: readonly SortOption[] = [
	{ id: 'title', label: 'Title A–Z', field: 'title', direction: 'asc' },
	{ id: 'title-desc', label: 'Title Z–A', field: 'title', direction: 'desc' },
	{ id: 'newest', label: 'Newest first', field: 'date-added', direction: 'desc' },
	{ id: 'oldest', label: 'Oldest first', field: 'date-added', direction: 'asc' },
	{ id: 'modified', label: 'Recently changed', field: 'date-modified', direction: 'desc' },
	{ id: 'rating', label: 'Highest rated', field: 'rating', direction: 'desc' }
];

export interface GalleryQuery {
	search: string;
	tag: string | null;
	folder: string | null;
	sort: string;
}

export const DEFAULT_QUERY: GalleryQuery = { search: '', tag: null, folder: null, sort: SORT_OPTIONS[0]!.id };

type Params = { get(name: string): string | null };

export function parseGalleryQuery(params: Params): GalleryQuery {
	const sort = params.get('sort');
	return {
		search: (params.get('q') ?? '').slice(0, 200),
		tag: params.get('tag') || null,
		folder: params.get('folder') || null,
		sort: SORT_OPTIONS.some((o) => o.id === sort) ? sort! : DEFAULT_QUERY.sort
	};
}

/** The URL with the query parameters set; defaults are left out. Other parameters stay. */
export function withGalleryQuery(url: URL | string, query: GalleryQuery): URL {
	const next = new URL(url);
	const set = (name: string, value: string | null) => {
		if (value) next.searchParams.set(name, value);
		else next.searchParams.delete(name);
	};
	set('q', query.search.trim() || null);
	set('tag', query.tag);
	set('folder', query.folder);
	set('sort', query.sort === DEFAULT_QUERY.sort ? null : query.sort);
	return next;
}

export function sortOption(id: string): SortOption {
	return SORT_OPTIONS.find((o) => o.id === id) ?? SORT_OPTIONS[0]!;
}

/** Core's filter state for the query. Facets the gallery does not show stay at their defaults. */
export function toFilterState(query: GalleryQuery): GalleryFilterState {
	const sort = sortOption(query.sort);
	return {
		...DEFAULT_GALLERY_STATE,
		search: query.search,
		tag: query.tag,
		folder: query.folder,
		sortField: sort.field,
		sortDirection: sort.direction
	};
}

export function isFiltered(query: GalleryQuery): boolean {
	return query.search.trim() !== '' || query.tag !== null || query.folder !== null;
}
