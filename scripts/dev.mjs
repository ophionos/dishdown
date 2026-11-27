#!/usr/bin/env node
// Starts `vite dev` for apps/web with the committed sample data, on any OS.
//
//   npm run dev                 examples/en, locale from DISHDOWN_LOCALE or "en"
//   npm run dev -- --locale=pt-PT   examples/pt-PT (also when DISHDOWN_LOCALE=pt-PT)
//   npm run dev -- --port 5174  (other arguments go to vite)
//
// DISHDOWN_DATA_DIR and DISHDOWN_LOCALE from the environment win over these
// defaults. The runtime default of the server itself stays "./data"; only this
// launcher points at the examples. The data dir is passed as an absolute path,
// because vite runs with apps/web as its working directory.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const webDir = resolve(root, 'apps', 'web');

const viteArgs = [];
let locale;
for (const arg of process.argv.slice(2)) {
	const m = arg.match(/^--locale=(.+)$/);
	if (m) locale = m[1];
	else viteArgs.push(arg);
}

const env = { ...process.env };
if (locale) env.DISHDOWN_LOCALE = locale;
// Each example set is written in one recipe language, and the server parses with one
// locale: pick the set that matches it.
env.DISHDOWN_DATA_DIR ||= resolve(root, 'examples', env.DISHDOWN_LOCALE === 'pt-PT' ? 'pt-PT' : 'en');

// Run vite's JS entry with this Node binary. Spawning `npm` or `vite.cmd`
// would need a shell on Windows (Node refuses .cmd files without one).
const require = createRequire(resolve(webDir, 'package.json'));
const viteBin = resolve(dirname(require.resolve('vite/package.json')), 'bin', 'vite.js');

console.log(`[dishdown] DISHDOWN_DATA_DIR=${env.DISHDOWN_DATA_DIR} DISHDOWN_LOCALE=${env.DISHDOWN_LOCALE ?? '(default en)'}`);
const child = spawn(process.execPath, [viteBin, 'dev', ...viteArgs], { cwd: webDir, env, stdio: 'inherit' });

for (const signal of ['SIGINT', 'SIGTERM']) {
	process.on(signal, () => child.kill(signal));
}
child.on('exit', (code, signal) => {
	process.exit(code ?? (signal ? 1 : 0));
});
