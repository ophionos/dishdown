import { defineConfig } from 'vitest/config';
import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';

// Since SvelteKit 2.62 the kit config is passed to the sveltekit() plugin directly
// and svelte.config.js is ignored. Do not create one: it would be silently dead.
export default defineConfig({
	plugins: [
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			adapter: adapter()
		})
	],
	ssr: {
		// @dishdown/core ships TypeScript source (its exports point at src/index.ts),
		// so it must be compiled into the server bundle. Node cannot load .ts from
		// node_modules. Bundling it also means the production server needs no
		// node_modules entry for core: build/ is self-contained for it.
		noExternal: ['@dishdown/core']
	},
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
