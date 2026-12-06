// WHICH CI A PULL REQUEST RUNS, as plain functions (ci-labels.ts and ci-plan.ts read them; tested in
// ci-stack.test.ts). A STACKED PR (its base is another PR's branch) runs format, lint, check and size
// only: its e2e runs once, on its stack's PR into main (or with `ci:full`), and an opt-in set runs on
// any PR that carries its label. A BATCHED PR (CI folded it into a ci/integration-* batch and
// labelled it `batched`) runs format, lint, check and size only, even with `ci:full`: the rest runs on
// the batch, and the PR lands only through the batch's green run, so its own `ci ok` is red while it
// carries the label (e2e.yml).

/** The label CI adds when it folds a PR into an integration batch, and removes when it pulls it out. */
export const BATCHED = 'batched';

/** The PR carries `batched`: its e2e and opt-in sets run on its batch, not on the PR. */
export function is_batched(carried: readonly string[]): boolean {
	return carried.includes(BATCHED);
}

/** The long-lived branches (AGENTS.md "How work lands"): a PR into one is never stacked. */
const LONG_LIVED = /^(main|latest|lts-.+)$/;

/** A PR into `base` is stacked on another PR. */
export function is_stacked(base: string): boolean {
	return !!base && !LONG_LIVED.test(base);
}

/**
 * The opt-in job sets, and the labels that turn each on. A label is only ever added by hand: no PR
 * earns one. `ci:bench` turns on the preview too, since the app benchmark installs the published build.
 */
const SETS: ReadonlyMap<string, readonly string[]> = new Map([
	['bench', ['ci:bench']],
	['preview', ['ci:preview', 'ci:bench']],
	['coverage', ['ci:coverage']]
]);

/** The labels a PR carries turn on the opt-in `set` (`ci:full` turns on every one). A batched PR runs none: its batch does. */
export function runs(set: string, carried: readonly string[]): boolean {
	const turned_on_by = SETS.get(set);
	if (!turned_on_by) throw new Error(`ci-labels: no opt-in set named "${set}"`);
	if (is_batched(carried)) return false;
	return carried.includes('ci:full') || turned_on_by.some((l) => carried.includes(l));
}
