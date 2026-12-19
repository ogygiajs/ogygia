// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000067438, 40 actions, faults: drop; #2682). Signature
// 5244410f1f: mpa-equivalence on /ooo. The tab, navigated there, filled its three out-of-order
// holes; the MPA check's fresh load had its batch of holes refused by buggify's `batch.refused` (a
// 503), so it kept its fallbacks. Buggify now fails at most two of a document's tries, so the fresh
// load's holes answer on a later try: a sim bug, not the runtime's (test/lost-answers.node.test.ts).
// No seed of a plan to /ooo reached it after a fork mixed its name into its parent's key (#2962),
// so the ordering is driven here: the tab's batch is left alone, then buggify refuses the fresh
// load's every batch it may. With `batch.refused` out of TRY_FAILING_POINTS (src/world.ts) the
// fresh load keeps its fallbacks and the MPA check says so.
// (Skipped without `OGYGIA_RULES=1 VITE_SIM_BUILD=v1 vite build` in apps/palaestra.)
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { mpa_equivalent } from '../../src/oracles.ts';
import { World } from '../../src/world.ts';

const OUTPUT = fileURLToPath(
	new URL('../../../../apps/palaestra/.svelte-kit/output', import.meta.url)
);
const built = existsSync(`${OUTPUT}/server/index.js`);

describe.skipIf(!built)('found: a reference load whose batch buggify refused', () => {
	it("finds no MPA difference on /ooo: the fresh load's holes answer after a refused batch", async () => {
		const world = await World.make({
			seed: 1,
			builds: [{ id: 'v1', output: OUTPUT }],
			buggify: { on: 1, fires: 1, aim: ['batch.refused'] }
		});
		try {
			const v = world.visitor('v');
			const tab = world.tab(v);
			const refused = { on: false, asked: 0, fired: 0 };
			world.buggified.set('batch.refused', refused);
			await world.go(tab, 'goto', '/ooo');
			await world.quiesce();
			await world.loop.run(60_000);
			await world.quiesce();
			refused.on = true;
			const b = await mpa_equivalent(world, v, tab);
			expect(refused.fired, "the case it is for: the fresh load's batch refused").toBeGreaterThan(
				0
			);
			expect(b).toBeNull();
		} finally {
			await world.end();
		}
	}, 120_000);
});
