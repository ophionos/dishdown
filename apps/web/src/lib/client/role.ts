/**
 * What the signed-in person may change (#139). The server refuses every change
 * of a read-only sign-in; the pages hide the controls for it. A missing role (a
 * page that has no layout data) counts as full, so nothing is hidden by mistake;
 * the server decides either way.
 */
export type RoleName = 'full' | 'read-only';

/** True when the person may change recipes, the plan, the list's contents and the settings. */
export function canChange(role: RoleName | null | undefined): boolean {
	return role !== 'read-only';
}
