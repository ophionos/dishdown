import { describe, expect, it } from 'vitest';
import { FEATURES, allFeaturesOn, effectiveFeatures, featureGate, featureOfPath, parseFeaturesOff, type Feature } from './feature-types.ts';

const without = (...off: Feature[]) => ({ ...allFeaturesOn(), ...Object.fromEntries(off.map((f) => [f, false])) });

describe('effectiveFeatures', () => {
	it('keeps everything on', () => {
		expect(effectiveFeatures(allFeaturesOn())).toEqual(allFeaturesOn());
	});

	it('turns the pantry off with the list', () => {
		const e = effectiveFeatures(without('list'));
		expect(e.pantry).toBe(false);
		expect(e.list).toBe(false);
		expect(e.plan).toBe(true);
	});

	it('turns the suggester off with the plan', () => {
		const e = effectiveFeatures(without('plan'));
		expect(e.suggest).toBe(false);
		expect(e.list).toBe(true);
	});

	it('keeps the others independent', () => {
		for (const f of ['nutrition', 'cookHistory', 'share', 'aiImport'] as const) {
			const e = effectiveFeatures(without(f));
			expect(FEATURES.filter((x) => !e[x])).toEqual([f]);
		}
	});
});

describe('parseFeaturesOff', () => {
	it('reads a JSON array of ids', () => {
		expect([...parseFeaturesOff('["pantry","share"]')]).toEqual(['pantry', 'share']);
	});

	it('means all on for a missing or bad value', () => {
		expect(parseFeaturesOff(undefined).size).toBe(0);
		expect(parseFeaturesOff('{bad').size).toBe(0);
		expect(parseFeaturesOff('{"plan":true}').size).toBe(0);
		expect(parseFeaturesOff('"plan"').size).toBe(0);
	});

	it('ignores unknown ids', () => {
		expect([...parseFeaturesOff('["plan","banana",3,null]')]).toEqual(['plan']);
	});
});

describe('featureOfPath', () => {
	it('maps by whole segments', () => {
		expect(featureOfPath('/plan')).toBe('plan');
		expect(featureOfPath('/plan/__data.json')).toBe('plan');
		expect(featureOfPath('/planner')).toBeNull();
		expect(featureOfPath('/api/plan/events')).toBe('plan');
		expect(featureOfPath('/api/v1/plan')).toBe('plan');
		expect(featureOfPath('/feed/abc.ics')).toBe('plan');
		expect(featureOfPath('/list')).toBe('list');
		expect(featureOfPath('/api/list/events')).toBe('list');
		expect(featureOfPath('/api/v1/list/check')).toBe('list');
		expect(featureOfPath('/pantry')).toBe('pantry');
		expect(featureOfPath('/api/pantry')).toBe('pantry');
		expect(featureOfPath('/api/v1/pantry')).toBe('pantry');
		expect(featureOfPath('/api/v1/pantry/items')).toBe('pantry');
		expect(featureOfPath('/api/nutrition')).toBe('nutrition');
		expect(featureOfPath('/api/recipes/x/history')).toBe('cookHistory');
		expect(featureOfPath('/api/suggest')).toBe('suggest');
		expect(featureOfPath('/api/suggest/modes')).toBe('suggest');
		expect(featureOfPath('/s/tok')).toBe('share');
		expect(featureOfPath('/s/tok/images/a.jpg')).toBe('share');
		expect(featureOfPath('/api/shares')).toBe('share');
	});

	it('leaves the rest alone', () => {
		expect(featureOfPath('/api/recipes/x')).toBeNull();
		expect(featureOfPath('/api/recipes')).toBeNull();
		expect(featureOfPath('/mcp')).toBeNull();
		expect(featureOfPath('/api/import')).toBeNull();
		expect(featureOfPath('/')).toBeNull();
		expect(featureOfPath('/settings')).toBeNull();
		expect(featureOfPath('/sx')).toBeNull();
	});
});

describe('featureGate', () => {
	it('passes everything when the feature is on', () => {
		expect(featureGate('/api/plan', allFeaturesOn())).toBe('pass');
		expect(featureGate('/mcp', without('list', 'plan'))).toBe('pass');
	});

	it('lets a page route through to its load', () => {
		const off = without('plan', 'list', 'share');
		expect(featureGate('/plan', off)).toBe('pass');
		expect(featureGate('/plan/__data.json', off)).toBe('pass');
		expect(featureGate('/list', off)).toBe('pass');
		expect(featureGate('/pantry', without('pantry'))).toBe('pass');
		expect(featureGate('/s/tok', off)).toBe('pass');
		expect(featureGate('/s/tok/__data.json', off)).toBe('pass');
	});

	it('refuses an endpoint as JSON, a share image as plain text', () => {
		const off = without('plan', 'list', 'share', 'nutrition', 'cookHistory');
		expect(featureGate('/api/plan', off)).toBe('json');
		expect(featureGate('/api/plan/events', off)).toBe('json');
		expect(featureGate('/api/list', off)).toBe('json');
		expect(featureGate('/s/tok/images/a.jpg', off)).toBe('plain');
		expect(featureGate('/api/shares', off)).toBe('json');
		expect(featureGate('/api/nutrition', off)).toBe('json');
		expect(featureGate('/api/recipes/x/history', off)).toBe('json');
	});

	it('refuses the API as JSON and the feed with its headers', () => {
		const off = without('plan', 'list');
		expect(featureGate('/api/v1/plan', off)).toBe('json');
		expect(featureGate('/api/v1/list/items', off)).toBe('json');
		expect(featureGate('/feed/abc.ics', off)).toBe('feed');
		expect(featureGate('/api/v1/pantry/items', without('pantry'))).toBe('json');
	});

	it('follows the needs: no plan, no suggester', () => {
		expect(featureGate('/api/suggest', effectiveFeatures(without('plan')))).toBe('json');
	});
});
