import { page } from '$app/state';
import { canChange, type RoleName } from './role.ts';

/**
 * Reads the role from the layout data of the current page: `can.change` is false
 * for a read-only sign-in. Use it in `{#if can.change}` around a control that
 * makes a change; the check boxes of the list stay outside it.
 */
export const can = {
	get change(): boolean {
		return canChange((page.data as { role?: RoleName }).role);
	}
};
