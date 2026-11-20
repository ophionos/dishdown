// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		// interface Error {}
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
