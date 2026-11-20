#!/usr/bin/env node
// Prints a password hash for DISHDOWN_AUTH=basic (DESIGN.md §7).
//
//   npm run hash-password                    asks twice, without echo
//   printf '%s' "$PW" | npm run hash-password   reads the password from stdin
//
// Put the output in DISHDOWN_BASIC_PASSWORD_HASH, or in a file named by
// DISHDOWN_BASIC_PASSWORD_HASH_FILE (Docker secrets). In a shell, quote it with
// single quotes: the hash contains "$".
//
// The format is the one apps/web/src/lib/server/auth.ts reads:
// scrypt$<log2 N>$<r>$<p>$<salt>$<hash>, salt and hash in base64url. This file
// has no imports from the app, so it also runs next to a built app.
import { randomBytes, scrypt } from 'node:crypto';
import { stdin, stdout, stderr, exit, argv } from 'node:process';

const R = 8;
const P = 1;
const KEY_LENGTH = 32;

let logN = 15;
for (const arg of argv.slice(2)) {
	const m = /^--log-n=(\d+)$/.exec(arg);
	if (m && Number(m[1]) >= 10 && Number(m[1]) <= 22) logN = Number(m[1]);
	else {
		stderr.write(`Unknown argument: ${arg}\n`);
		exit(2);
	}
}

function readPiped() {
	return new Promise((resolve, reject) => {
		const chunks = [];
		stdin.on('data', (c) => chunks.push(c));
		stdin.on('end', () => resolve(Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '')));
		stdin.on('error', reject);
	});
}

/** One line from the terminal, without echo. */
function ask(prompt) {
	return new Promise((resolve) => {
		stderr.write(prompt);
		stdin.setRawMode(true);
		stdin.resume();
		let text = '';
		const onData = (buf) => {
			for (const ch of buf.toString('utf8')) {
				if (ch === '\r' || ch === '\n') {
					stdin.setRawMode(false);
					stdin.pause();
					stdin.off('data', onData);
					stderr.write('\n');
					resolve(text);
					return;
				}
				if (ch === '\u0003') {
					stderr.write('\n');
					exit(130);
				}
				if (ch === '\u007f' || ch === '\b') text = text.slice(0, -1);
				else text += ch;
			}
		};
		stdin.on('data', onData);
	});
}

let password;
if (stdin.isTTY) {
	password = await ask('Password: ');
	const again = await ask('Again: ');
	if (again !== password) {
		stderr.write('The two passwords differ. Nothing was printed.\n');
		exit(1);
	}
} else {
	password = await readPiped();
}
if (password === '') {
	stderr.write('The password is empty. Nothing was printed.\n');
	exit(1);
}

const salt = randomBytes(16);
const N = 2 ** logN;
scrypt(password.normalize('NFC'), salt, KEY_LENGTH, { N, r: R, p: P, maxmem: 256 * N * R }, (error, key) => {
	if (error) {
		stderr.write(`${error.message}\n`);
		exit(1);
	}
	stdout.write(`scrypt$${logN}$${R}$${P}$${salt.toString('base64url')}$${key.toString('base64url')}\n`);
});
