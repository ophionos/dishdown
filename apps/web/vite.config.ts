import { defineConfig } from 'vitest/config';
import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';

// SvelteKit 3 takes its config as options of the sveltekit() plugin and no longer
// supports svelte.config.js. Do not create one.
export default defineConfig({
	plugins: [
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			adapter: adapter(),
			// The layout registers the worker itself, so the public page of a share
			// link (/s/<token>) never installs it (DESIGN.md §11 step 6e).
			serviceWorker: { register: false }
		})
	],
	// @dishdown/core ships TypeScript source. adapter-node 6 already bundles everything
	// outside `dependencies`, but this explicit entry keeps core bundled even if someone
	// later moves it into `dependencies` (raw .ts in node_modules would fail at runtime).
	ssr: { noExternal: ['@dishdown/core'] },
	test: {
		expect: { requireAssertions: true },
		projects: [
			{
				extends: './vite.config.ts',
				test: {
					name: 'server',
					environment: 'node',
					include: ['src/**/*.{test,spec}.{js,ts}'],
					exclude: ['src/**/*.svelte.{test,spec}.{js,ts}']
				}
			}
		]
	}
});
