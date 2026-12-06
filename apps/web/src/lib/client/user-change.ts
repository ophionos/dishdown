/**
 * Offline data belongs to the user who saw it. When the signed-in user on a device changes, the saved pages
 * (`dishdown-pages-*`) and the list queue of the earlier user (every stored
 * version) are deleted before anything else runs. There is no Sign out button:
 * basic auth has no reliable sign-out, and header mode signs out at the proxy.
 *
 * The queue is removed synchronously, because the list page and the layout
 * send it as soon as they mount. The cache deletion is asynchronous; the layout waits for it
 * before it asks the service worker to save pages again.
 *
 * A device that never saw a user (no saved value) counts as "no user": a first
 * visit in `none` or `basic` mode clears nothing.
 */
import { QUEUE_STORAGE_KEYS } from './list-queue.ts';

export const USER_STORAGE_KEY = 'dishdown.user.v1';
/**
 * The role the device saw last (#139). In `basic` mode both passwords have no
 * user id, so a change of role counts as a change of user: the saved pages
 * of the other role and its queue go. Absent means "full", so a device from
 * before roles clears nothing.
 */
export const ROLE_STORAGE_KEY = 'dishdown.role.v1';
export const PAGE_CACHE_PREFIX = 'dishdown-pages-';

interface UserStorage {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
}

interface PageCaches {
	keys(): Promise<string[]>;
	delete(name: string): Promise<boolean>;
}

export interface UserChange {
	/** True when the device saw another user before. */
	changed: boolean;
	/** Settles when the page caches are gone (never rejects). */
	done: Promise<void>;
}

function savedUser(storage: UserStorage): string | null {
	try {
		const value: unknown = JSON.parse(storage.getItem(USER_STORAGE_KEY) ?? 'null');
		return typeof value === 'string' ? value : null;
	} catch {
		return null;
	}
}

function savedRole(storage: UserStorage): 'full' | 'read-only' {
	return storage.getItem(ROLE_STORAGE_KEY) === 'read-only' ? 'read-only' : 'full';
}

export function noteUser(
	userId: string | null,
	deps: { storage: UserStorage | null; caches: PageCaches | null },
	role: 'full' | 'read-only' = 'full'
): UserChange {
	const { storage, caches } = deps;
	if (!storage) return { changed: false, done: Promise.resolve() };
	let changed = false;
	try {
		changed = savedUser(storage) !== userId || savedRole(storage) !== role;
		if (changed) {
			for (const key of QUEUE_STORAGE_KEYS) storage.removeItem(key);
		}
		storage.setItem(USER_STORAGE_KEY, JSON.stringify(userId));
		if (role === 'full') storage.removeItem(ROLE_STORAGE_KEY);
		else storage.setItem(ROLE_STORAGE_KEY, role);
	} catch {
		// Storage is blocked: there is no queue and no saved user to compare.
		return { changed: false, done: Promise.resolve() };
	}
	if (!changed || !caches) return { changed, done: Promise.resolve() };
	const done = (async () => {
		try {
			const names = await caches.keys();
			await Promise.all(names.filter((n) => n.startsWith(PAGE_CACHE_PREFIX)).map((n) => caches.delete(n)));
		} catch {
			// No cache API (an insecure origin): nothing was saved.
		}
	})();
	return { changed, done };
}
