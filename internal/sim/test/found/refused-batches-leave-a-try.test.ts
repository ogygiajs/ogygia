// FOUND BY THE SIMULATOR (seed 1000078442, faults: delay, redirect; #2758): a new tab goes to
// /bench-cms/holes, and buggify refuses its holes' batch (a 503) three times in a row. Each hole
// spends its three tries on the refused batches, gives up, and the page says `region_fetch_failed`
// twice: right for a server that refused three times, but the points that fail a hole's try must
// leave every hole a third try that answers (src/world.ts TRY_FAILING_POINTS), or NO WASTE cannot
// tell a give-up they caused from one ogygia made. Pinned as that one action once a fork mixed its
// name into its parent's key (#2962): seed 2 refuses the new tab's batch. (Skipped without
// `OGYGIA_RULES=1 VITE_SIM_BUILD=v1 vite build` in apps/palaestra.)
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run, type Plan } from '../../src/cli.ts';

const built = existsSync(
	fileURLToPath(
		new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url)
	)
);

const PLAN: Plan = { actions: [{ kind: 'open', path: '/bench-cms/holes' }] };

describe.skipIf(!built)('found: refused batches leave a try', () => {
	it('a page whose hole batch buggify refuses still fills its holes and says nothing (seed 2)', async () => {
		const r = await run(2, PLAN.actions.length, Infinity, undefined, PLAN);
		expect(
			r.buggified.some((b) => b.startsWith('batch.refused')),
			'the case it is for'
		).toBe(true);
		expect(r.broken.filter((b) => b.oracle === 'waste').map((b) => b.detail)).toEqual([]);
	}, 300_000);
});
