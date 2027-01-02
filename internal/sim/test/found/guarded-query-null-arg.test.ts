// FOUND BY THE SIMULATOR (palaestra, seed 2, shrunk to 3 actions): on /boundary, pressing "Search B"
// twice 300 ms apart sends a THIRD boxSearch with the argument `null` (payload `[null]`). The
// server refuses it (400), and the rejection is unhandled. The page guards the call with
// `{#if qb}<Region of={boxSearch(qb)}>`, so `qb` is never null where it runs.
//
// The cause was Svelte's async mode, not ogygia or Kit (#1046, fixed in Svelte 5.58.1): with two
// overlapping updates, the guarded branch's prop expression ran again with the value from before
// the first update, and the child's `await of` awaited it. The refusal now takes the region down
// with region_rerender_failed (#2392), so the test looks for the refusal's words, not one
// signature. (Skipped without the app built for the simulator.)
//
//   1. tab 0: click link #935
//   2. new tab at /boundary
//   3. tab 1: press button #617 ("Search B"), then again 300 ms later
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Plan } from '../../src/cli.ts';

const APP = fileURLToPath(new URL('../../../../apps/palaestra', import.meta.url));
const ready = ['/.svelte-kit/sim-builds/v1', '/.svelte-kit/output'].some((b) =>
	existsSync(`${APP}${b}/server/index.js`)
);

const SEED = 2;
const SEARCH_B = 'button og-region "Search B"';
const PLAN: Plan = {
	actions: [
		{ kind: 'click', tab: 0, nth: 935, names: ['link /plain'] },
		{ kind: 'open', path: '/boundary' },
		{ kind: 'twice', tab: 1, nth: 617, after: 300, names: [SEARCH_B, SEARCH_B] }
	]
};

describe.skipIf(!ready)(
	'found: a guarded remote query runs with the value its guard rules out',
	() => {
		it('two quick searches send no query with a null argument, so nothing is refused', async () => {
			process.env.SIM_APP = APP;
			const { run } = await import('../../src/cli.ts');
			const searches: Array<{ at: number; ended: number }> = [];
			const res = await run(
				SEED,
				PLAN.actions.length,
				Infinity,
				async (world) => {
					for (const e of world.network.exchanges)
						if (new URL(e.url).pathname.endsWith('/boxSearch'))
							searches.push({ at: e.at, ended: e.ended_at ?? Infinity });
				},
				PLAN
			);
			expect(res.missed, 'the case it is for: both presses found "Search B"').toEqual([]);
			const [first, second] = searches;
			expect(second, 'the case it is for: each press sent its search').toBeDefined();
			expect(
				second!.at,
				'the case it is for: the second search went out while the first was on its way'
			).toBeLessThan(first!.ended);
			expect(res.broken.filter((b) => /Bad Request|#1046/.test(b.detail))).toEqual([]);
		}, 300_000);
	}
);
