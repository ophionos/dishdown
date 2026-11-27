// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
import type { ErrorCode, ErrorParams } from '#lib/error-codes.ts';

declare global {
	namespace App {
		/**
		 * `message` stays English. An error a user can see also has a `code`
		 * (and `params`), which the page turns into its own language
		 * (`lib/error-codes.ts`, `lib/client/error-text.ts`).
		 */
		interface Error {
			code?: ErrorCode;
			params?: ErrorParams;
		}
		interface Locals {
			/**
			 * The signed-in user's id, stored on check-offs and contributions
			 * (DESIGN.md §7). Set by `handle` in hooks.server.ts: the proxy's user in
			 * `header` mode, null in `none` and `basic` and on public paths.
			 */
			userId: string | null;
		}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
