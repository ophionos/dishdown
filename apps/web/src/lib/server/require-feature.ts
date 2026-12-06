import { error } from '@sveltejs/kit';
import type { Feature } from '#lib/feature-types.ts';
import type { AppState } from './app-state.ts';

/** The 404 of a feature that is turned off (#124). Page loads call it first; `handle` lets page routes through to it. */
export function requireFeature(app: Pick<AppState, 'features'>, feature: Feature): void {
	if (!app.features.effective()[feature]) error(404, 'This feature is turned off in Settings.', { code: 'featureOff' });
}
