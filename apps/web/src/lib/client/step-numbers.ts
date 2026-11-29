/**
 * The number of the first step of an instruction group, as the recipe page
 * numbers them: the steps of every group count on from the groups before.
 */
export function stepNumberStart(groups: readonly { steps: readonly unknown[] }[], groupIndex: number): number {
	let n = 1;
	for (let i = 0; i < groupIndex; i++) n += groups[i]!.steps.length;
	return n;
}
