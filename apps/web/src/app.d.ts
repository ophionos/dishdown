// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
import type { ErrorCode, ErrorParams } from '#lib/error-codes.ts';

declare global {
	/** The version in `apps/web/package.json`, set by `define` in `vite.config.ts`. */
	const __DISHDOWN_VERSION__: string;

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
			 * Set by `handle` in hooks.server.ts: the proxy's user in
			 * `header` mode, null in `none` and `basic` and on public paths.
			 */
			userId: string | null;
			/**
			 * Set by `handle` only on a calendar feed request (`/feed/<token>.ics`)
			 * whose token is a valid `plan:feed` token. The feed route needs it.
			 */
			feedToken?: import('#lib/access-token-types.ts').AccessTokenView;
			/**
			 * Set by `handle` only on an API or MCP request (`isApiPath`) whose
			 * Bearer token is a valid `api` token. The API routes need it.
			 */
			apiToken?: import('#lib/access-token-types.ts').AccessTokenView;
		}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
