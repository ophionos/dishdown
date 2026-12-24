/**
 * Runs `import-read.ts` in a process of its own, so a hostile page cannot stop
 * the server: reading is synchronous, and on the main thread one page could
 * hold every request for hours. A read over the time or the memory limit ends
 * with `importTooComplex`, and only that import fails.
 *
 * A process, not a worker thread: the `resourceLimits` of a worker did not hold
 * when measured (Node 22 and 26: 64 MB asked, over 1.5 GB used), and a process
 * out of memory ends alone.
 *
 * One process per import: imports are rare, and a page leaves nothing behind
 * for the next one. One at a time, so several hostile pages cannot take every
 * core. The process gets no environment (the AI key and the password hashes
 * are there).
 */
import { spawn } from 'node:child_process';
import childCode from 'virtual:dishdown-import-child';
import type { ErrorCode, ErrorParams } from '#lib/error-codes.ts';
import { ImportError, type FetchedPage, type ImportResult } from './import-read.ts';

export interface ReadLimits {
	/** A normal page of 5 MB takes 0.2 s on a desktop computer. The rest is room for a Raspberry Pi. */
	timeoutMs: number;
	maxHeapMb: number;
}
export const READ_LIMITS: ReadLimits = { timeoutMs: 10_000, maxHeapMb: 256 };

export type ImportTask =
	| { kind: 'page'; page: FetchedPage; url: string; locale: string }
	| { kind: 'text'; text: string; title: string; locale: string };

export type ImportAnswer =
	| { result: ImportResult }
	| { refused: { code: ErrorCode; message: string; status: number; params: ErrorParams | undefined } }
	| { tooComplex: true };

const tooComplex = (): ImportError =>
	new ImportError('importTooComplex', 'This page or text is too complex to read. Copy only the recipe text and use "Read text".');

function runChild(task: ImportTask, limits: ReadLimits): Promise<ImportResult> {
	return new Promise((resolve, reject) => {
		// The program comes on stdin ("-"): it is too long for an argument.
		const child = spawn(process.execPath, [`--max-old-space-size=${limits.maxHeapMb}`, '-'], {
			env: {},
			stdio: ['pipe', 'ignore', 'pipe', 'ipc'],
			serialization: 'advanced',
			windowsHide: true
		});
		const kill = (): void => void child.kill('SIGKILL');
		// A busy read does not notice that the server is gone.
		process.once('exit', kill);
		const timer = setTimeout(() => {
			reject(tooComplex());
			kill();
		}, limits.timeoutMs);

		let stderr = '';
		child.stderr!.setEncoding('utf8').on('data', (chunk: string) => {
			stderr = (stderr + chunk).slice(-4000);
		});
		child.once('message', (message) => {
			const answer = message as ImportAnswer;
			if ('result' in answer) resolve(answer.result);
			else if ('refused' in answer) reject(new ImportError(answer.refused.code, answer.refused.message, answer.refused.status, answer.refused.params));
			else reject(tooComplex());
		});
		child.once('error', reject);
		// After an answer or a timeout the promise is settled, and these change nothing.
		child.once('close', (code, signal) => {
			clearTimeout(timer);
			process.off('exit', kill);
			if (stderr.includes('heap out of memory')) reject(tooComplex());
			else reject(new Error(`The import process stopped without an answer (${signal ?? code}). ${stderr}`));
		});
		// A process that ends early closes its pipes: `close` reports it.
		child.stdin!.on('error', () => undefined);
		child.stdin!.end(childCode);
		child.send(task, () => undefined);
	});
}

let last: Promise<unknown> = Promise.resolve();

/** Reads a page or a text. Throws an ImportError for every refusal and for a read over the limits. */
export function runImport(task: ImportTask, limits: ReadLimits = READ_LIMITS): Promise<ImportResult> {
	const run = last.then(() => runChild(task, limits));
	last = run.catch(() => undefined);
	return run;
}
