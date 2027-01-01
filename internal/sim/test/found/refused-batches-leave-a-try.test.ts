// FOUND BY THE SIMULATOR (seed 1000078442, faults: delay, redirect; #2758): a new tab goes to
// /bench-cms/holes, and buggify refuses its holes' batch (a 503) three times in a row. Each hole
// spends its three tries on the refused batches, gives up, and the page says `region_fetch_failed`
// twice: right for a server that refused three times, but the points that fail a hole's try must
// leave every hole a third try that answers (src/world.ts TRY_FAILING_POINTS), or NO WASTE cannot
// tell a give-up they caused from one ogygia made. Once a fork mixed its name into its parent's key
// (#2962) no seed of a plan of /bench-cms/holes refused its batch three times within the search, so
// the ordering is pinned here: buggify aimed at `batch.refused`, refusing every batch it may. With
// `batch.refused` out of TRY_FAILING_POINTS, both holes give up and the page says so. (Skipped
// without `OGYGIA_RULES=1 VITE_SIM_BUILD=v1 vite build` in apps/palaestra.)
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { fallback_stands } from '../../src/oracles.ts';
import { World } from '../../src/world.ts';

const OUTPUT = fileURLToPath(
	new URL('../../../../apps/palaestra/.svelte-kit/output', import.meta.url)
);
const built = existsSync(`${OUTPUT}/server/index.js`);

describe.skipIf(!built)('found: refused batches leave a try', () => {
	it('a page whose hole batch buggify refuses still fills its holes and says nothing', async () => {
		const world = await World.make({
			seed: 1,
			builds: [{ id: 'v1', output: OUTPUT }],
			buggify: { on: 1, fires: 1, aim: ['batch.refused'] }
		});
		try {
			const tab = world.tab(world.visitor('v'));
			await world.go(tab, 'goto', '/bench-cms/holes');
			await world.quiesce();
			await world.loop.run(60_000);
			await world.quiesce();
			expect(
				world.buggified.get('batch.refused')?.fired,
				'the case it is for: the batch refused, again'
			).toBeGreaterThan(0);
			expect(tab.console.filter((l) => l.includes('region_fetch_failed'))).toEqual([]);
			expect(fallback_stands(tab, world)).toBe(null);
		} finally {
			await world.end();
		}
	}, 300_000);
});
