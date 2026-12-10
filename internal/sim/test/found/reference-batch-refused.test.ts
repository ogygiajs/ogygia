// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000067438, 40 actions, faults: drop; #2682). Signature
// 5244410f1f: mpa-equivalence on /ooo. The tab, navigated there, filled its three out-of-order
// holes; the MPA check's fresh load had its batch of holes refused by buggify's `batch.refused` (a
// 503), so it kept its fallbacks. Buggify now fails at most two of a document's tries, so the fresh
// load's holes answer on a later try: a sim bug, not the runtime's (test/lost-answers.node.test.ts).
// (Skipped without `OGYGIA_RULES=1 VITE_SIM_BUILD=v1 vite build` in apps/palaestra.)
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { signature } from '../../src/ci.ts';
import { run } from '../../src/cli.ts';

const built = existsSync(
	fileURLToPath(
		new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url)
	)
);

describe.skipIf(!built)('found: a reference load whose batch buggify refused', () => {
	it("seed 1000067438 finds no MPA difference on /ooo: the fresh load's holes answer after a refused batch", async () => {
		const r = await run(1000067438, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '5244410f1f')).toEqual(
			[]
		);
	}, 120_000);
});
