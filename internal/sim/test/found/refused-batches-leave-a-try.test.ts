// FOUND BY THE SIMULATOR (seed 1000078442, faults: delay, redirect; #2758): a new tab goes to
// /bench-cms/holes, and buggify refuses its holes' batch (a 503) three times in a row. Each hole
// spends its three tries on the refused batches, gives up, and the page says `region_fetch_failed`
// twice: right for a server that refused three times, but the points that fail a hole's try must
// leave every hole a third try that answers (src/world.ts TRY_FAILING_POINTS), or NO WASTE cannot
// tell a give-up they caused from one ogygia made. (Skipped without `OGYGIA_RULES=1
// VITE_SIM_BUILD=v1 vite build` in apps/palaestra.)
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';

const built = existsSync(
	fileURLToPath(
		new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url)
	)
);

describe.skipIf(!built)('found: refused batches leave a try', () => {
	it('a page whose hole batch buggify refuses still fills its holes and says nothing (seed 1000078442)', async () => {
		const r = await run(1000078442, 16);
		expect(r.broken.filter((b) => b.oracle === 'waste').map((b) => b.detail)).toEqual([]);
	}, 300_000);
});
