import type { LayoutServerLoad } from './$types';

/**
 * The signed-in user (DESIGN.md §11 step 7). The layout compares it with the
 * user that the device saw last and clears the old user's offline data.
 */
export const load: LayoutServerLoad = ({ locals }): { userId: string | null } => ({ userId: locals.userId });
