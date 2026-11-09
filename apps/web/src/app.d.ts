// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		// interface Error {}
		interface Locals {
			/**
			 * The signed-in user's id, stored on check-offs and contributions
			 * (DESIGN.md §7). Always null until the auth modes of §11 step 7.
			 */
			userId: string | null;
		}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
