import { error } from '@sveltejs/kit';
import { BAD_REQUEST } from '#lib/error-codes.ts';

/** The JSON body of a request. Answers 400 `badRequest` when the body is not JSON. */
export async function readJson(request: Request): Promise<unknown> {
	try {
		return await request.json();
	} catch {
		error(400, 'The body must be JSON.', BAD_REQUEST);
	}
}
