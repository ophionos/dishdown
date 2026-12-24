/** The program of the import process (`import-runner.ts`). `vite.config.ts` bundles it into `virtual:dishdown-import-child`. */
import { ImportError, readPage, readText } from './import-read.ts';
import type { ImportAnswer, ImportTask } from './import-runner.ts';

function answer(task: ImportTask): ImportAnswer {
	try {
		return {
			result: task.kind === 'page' ? readPage(task.page, task.url, task.locale) : readText(task.text, task.title, task.locale)
		};
	} catch (e) {
		if (e instanceof ImportError) return { refused: { code: e.code, message: e.message, status: e.status, params: e.params } };
		// The stack overflows on data nested deeper than any recipe.
		if (e instanceof RangeError) return { tooComplex: true };
		throw e;
	}
}

process.once('message', (task) => {
	process.send!(answer(task as ImportTask), () => process.disconnect!());
});
