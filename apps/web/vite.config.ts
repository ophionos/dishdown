import { readFileSync } from 'node:fs';
import { basename, dirname, join, posix } from 'node:path';
import { build, type Rolldown } from 'vite';
import { defineConfig, type Plugin } from 'vitest/config';
import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';

/**
 * The shipped nutrition tables (#44) in the production build. The server reads
 * them with `fs` at run time (`src/lib/server/nutrition/shipped.ts`), so they
 * must not go into the JS bundle. Vite rewrites `new URL(<file>, import.meta.url)`
 * only for the client, and turns Rollup's file URLs into root paths, so in the
 * server build this plugin emits each file as `nutrition/<file>` in the server
 * output (adapter-node copies that folder to `build/server/`) and rewrites the
 * URL to the path from the chunk that holds the code to that file.
 */
function shippedNutrition(): Plugin {
	// The TypeScript transform runs first and may change the quotes.
	const pattern = /new URL\(\s*['"]\.\/data\/([a-z0-9-]+\.json)['"]\s*,\s*import\.meta\.url\s*\)/g;
	const placeholder = /__DISHDOWN_SHIPPED_NUTRITION__\/([a-z0-9-]+\.json)/g;
	return {
		name: 'dishdown-shipped-nutrition',
		apply: 'build',
		applyToEnvironment: (environment) => environment.config.consumer === 'server',
		transform(code, id) {
			if (!id.replaceAll('\\', '/').endsWith('/src/lib/server/nutrition/shipped.ts')) return null;
			let found = 0;
			const out = code.replace(pattern, (_match, file: string) => {
				found++;
				this.emitFile({ type: 'asset', fileName: `nutrition/${basename(file)}`, source: readFileSync(join(dirname(id), 'data', file)) });
				return `new URL(${JSON.stringify(`__DISHDOWN_SHIPPED_NUTRITION__/${file}`)}, import.meta.url)`;
			});
			if (found === 0) this.error("shipped.ts has no new URL('./data/<file>.json', import.meta.url) to rewrite.");
			return { code: out, map: null };
		},
		renderChunk(code, chunk) {
			if (!code.includes('__DISHDOWN_SHIPPED_NUTRITION__')) return null;
			const up = posix.relative(posix.dirname(chunk.fileName), 'nutrition') || '.';
			return { code: code.replace(placeholder, (_m, file: string) => `${up.startsWith('.') ? up : `./${up}`}/${file}`), map: null };
		}
	};
}

/**
 * The program of the import process (`src/lib/server/import/import-child.ts`) as
 * text: one CommonJS file with core and cheerio in it, which `import-runner.ts`
 * gives to Node on stdin. Text works the same in dev, in the specs and in the
 * build, with no extra file to find at run time.
 */
function importChild(): Plugin {
	const id = 'virtual:dishdown-import-child';
	const entry = join(import.meta.dirname, 'src/lib/server/import/import-child.ts');
	return {
		name: 'dishdown-import-child',
		resolveId: (source) => (source === id ? `\0${id}` : null),
		async load(loaded) {
			if (loaded !== `\0${id}`) return null;
			const out = (await build({
				configFile: false,
				root: import.meta.dirname,
				logLevel: 'warn',
				ssr: { noExternal: true },
				build: { ssr: entry, write: false, copyPublicDir: false, rolldownOptions: { output: { format: 'cjs', codeSplitting: false } } }
			})) as Rolldown.RolldownOutput;
			const chunk = out.output[0];
			// In dev, a change in any of its modules makes the program again.
			for (const file of chunk.moduleIds) if (!file.startsWith('\0')) this.addWatchFile(file);
			return `export default ${JSON.stringify(chunk.code)};`;
		}
	};
}

// SvelteKit 3 takes its config as options of the sveltekit() plugin and no longer
// supports svelte.config.js. Do not create one.
export default defineConfig({
	// The app version (#126), for MCP's serverInfo. Only the string goes into the
	// bundle, and a release changes package.json alone.
	define: {
		__DISHDOWN_VERSION__: JSON.stringify((JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }).version)
	},
	plugins: [
		shippedNutrition(),
		importChild(),
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			adapter: adapter(),
			// The layout registers the worker itself, so the public page of a share
			// link (/s/<token>) never installs it.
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
