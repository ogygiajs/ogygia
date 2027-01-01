// FOUND BY THE SIMULATOR (palaestra, seed 346200287; #2117): the visitor goes to /hole-kept/b,
// whose answer is slow, and presses forward while it is on its way. There is no entry ahead, so a
// browser does nothing and the page comes. The simulator called the navigation off first, and the
// tab kept a blank document at /hole-kept/b, judged against a fresh load (mpa-equivalence: `<html>`
// against `<html lang="en">`). Re-picked once a fork mixed its name into its parent's key (#2962):
// seed 1432 stalls the fifth go to /hole-kept/b past its 30 s budget, so the forward after it comes
// while the page is on its way. Without the `by`-entries check in `Browsers.#start`
// (src/browser.ts) it says dddc0896e5. (Skipped without the app built.)
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { signature } from '../../src/ci.ts';
import type { Plan } from '../../src/cli.ts';

const APP = fileURLToPath(new URL('../../../../apps/palaestra', import.meta.url));
const ready = ['/.svelte-kit/sim-builds/v1', '/.svelte-kit/output'].some((b) =>
	existsSync(`${APP}${b}/server/index.js`)
);

const SEED = 1432;
const PLAN: Plan = {
	actions: Array.from({ length: 5 }, () => [
		{ kind: 'goto' as const, tab: 0, path: '/hole-kept/b' },
		{ kind: 'forward' as const, tab: 0 }
	]).flat(),
	idle: true
};

/** When each action of a run's trace began, by its number. */
function began(log: readonly string[]): Map<number, number> {
	const at = new Map<number, number>();
	for (const line of log) {
		const m = /^(\d+) # action (\d+):/.exec(line);
		if (m) at.set(Number(m[2]), Number(m[1]));
	}
	return at;
}

describe.skipIf(!ready)('found: a forward with nowhere to go while a page is on its way', () => {
	it('leaves the page to come (dddc0896e5)', async () => {
		process.env.SIM_APP = APP;
		const { run } = await import('../../src/cli.ts');
		const res = await run(SEED, PLAN.actions.length, Infinity, undefined, PLAN);
		const at = began(res.log);
		expect(
			at.get(10)! - at.get(9)!,
			'the case it is for: the forward came while /hole-kept/b was on its way'
		).toBeGreaterThanOrEqual(30_000);
		expect(res.broken.filter((b) => signature(b) === 'dddc0896e5')).toEqual([]);
	}, 300_000);
});
