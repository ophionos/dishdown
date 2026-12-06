/**
 * Household feature toggles (#124), kept in `app_setting`: one row, `features.off`, a JSON
 * array of the ids whose own setting is off. Nothing stored means all on. Turning a feature
 * off never deletes data.
 */
import type { DatabaseSync } from 'node:sqlite';
import { StatementCache } from './db.ts';
import { FEATURES, allFeaturesOn, effectiveFeatures, parseFeaturesOff, type Feature, type FeatureFlags } from '#lib/feature-types.ts';

export const SETTING_FEATURES_OFF = 'features.off';

export class FeatureSettings {
	private readonly statements: StatementCache;

	constructor(
		db: DatabaseSync,
		/** Called after `set` changed an effective feature (#171): open pages must reload. */
		private readonly onEffectiveChanged: () => void = () => {}
	) {
		this.statements = new StatementCache(db);
	}

	private off(): Set<Feature> {
		const row = this.statements.prepare('SELECT value FROM app_setting WHERE key = ?').get(SETTING_FEATURES_OFF) as { value: string } | undefined;
		return parseFeaturesOff(row?.value);
	}

	/** The household's own setting of each feature, before the needs are applied. */
	own(): FeatureFlags {
		const flags = allFeaturesOn();
		for (const f of this.off()) flags[f] = false;
		return flags;
	}

	/** The own settings with the needs applied: what the app does. */
	effective(): FeatureFlags {
		return effectiveFeatures(this.own());
	}

	set(feature: Feature, on: boolean): void {
		const before = this.effective();
		const off = this.off();
		if (on) off.delete(feature);
		else off.add(feature);
		const value = JSON.stringify(FEATURES.filter((f) => off.has(f)));
		this.statements
			.prepare('INSERT INTO app_setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
			.run(SETTING_FEATURES_OFF, value);
		const after = this.effective();
		if (FEATURES.some((f) => before[f] !== after[f])) this.onEffectiveChanged();
	}
}
