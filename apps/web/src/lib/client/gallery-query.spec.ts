import { describe, expect, it } from 'vitest';
import { filterGalleryItems, sortGalleryItems, type GalleryItem } from '@dishdown/core';
import { isFiltered, parseGalleryQuery, toFilterState, withGalleryQuery } from './gallery-query.ts';
import { checkedKey, parseIdList } from './session-store.ts';

const params = (s: string) => new URLSearchParams(s);

function item(title: string, extra: Partial<GalleryItem> = {}): GalleryItem {
	return {
		path: `${title}.md`,
		title,
		folder: '',
		tags: [],
		ingredients: [],
		frontmatter: {},
		meta: { diet: [], allergens: [], times: { prep: null, cook: null, total: null }, favorite: false, cookedCount: 0, lastMade: null },
		rating: 0,
		created: 0,
		modified: 0,
		...extra
	};
}

describe('gallery query', () => {
	it('parses and defaults', () => {
		expect(parseGalleryQuery(params(''))).toEqual({ search: '', tag: null, folder: null, sort: 'title' });
		expect(parseGalleryQuery(params('q=arroz&tag=Vegan&sort=newest&folder=Sobremesas'))).toEqual({
			search: 'arroz',
			tag: 'Vegan',
			folder: 'Sobremesas',
			sort: 'newest'
		});
		expect(parseGalleryQuery(params('sort=bogus')).sort).toBe('title');
	});

	it('writes only non-default values', () => {
		const url = withGalleryQuery('http://x.test/?other=1', { search: '  ', tag: null, folder: null, sort: 'title' });
		expect(url.search).toBe('?other=1');
		const url2 = withGalleryQuery('http://x.test/', { search: 'sopa', tag: 'Food', folder: null, sort: 'rating' });
		expect(parseGalleryQuery(url2.searchParams)).toEqual({ search: 'sopa', tag: 'Food', folder: null, sort: 'rating' });
		expect(isFiltered({ search: '', tag: null, folder: null, sort: 'rating' })).toBe(false);
		expect(isFiltered({ search: 'x', tag: null, folder: null, sort: 'title' })).toBe(true);
	});

	it('drives core sort and filter', () => {
		const items = [
			item('Sopa de legumes', { tags: ['Food', 'Vegan'], created: 3 }),
			item('Arroz doce', { tags: ['Food', 'Dessert'], created: 1, folder: 'Sobremesas' }),
			item('Açorda', { tags: ['Food'], created: 2 })
		];
		const state = toFilterState(parseGalleryQuery(params('sort=newest')));
		const sorted = sortGalleryItems(filterGalleryItems(items, state, { myAllergens: [] }), state.sortField, state.sortDirection, { cookHistoryEnabled: false });
		expect(sorted.map((i) => i.title)).toEqual(['Sopa de legumes', 'Açorda', 'Arroz doce']);
		const accent = toFilterState(parseGalleryQuery(params('q=acor')));
		expect(filterGalleryItems(items, accent, { myAllergens: [] }).map((i) => i.title)).toEqual(['Açorda']);
		const tag = toFilterState(parseGalleryQuery(params('tag=Vegan')));
		expect(filterGalleryItems(items, tag, { myAllergens: [] }).map((i) => i.title)).toEqual(['Sopa de legumes']);
	});
});

describe('session id lists', () => {
	it('parses stored ids and ignores bad data', () => {
		expect([...parseIdList('["0-1","1-2"]')]).toEqual(['0-1', '1-2']);
		expect(parseIdList(null).size).toBe(0);
		expect(parseIdList('{bad').size).toBe(0);
		expect(parseIdList('{"a":1}').size).toBe(0);
		expect([...parseIdList('["a",3,null]')]).toEqual(['a']);
		expect(checkedKey('sopa')).toBe('dishdown.checked.v1:sopa');
	});
});
