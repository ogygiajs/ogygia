// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000067438, 40 actions, faults: drop; #2682). Signature
// 5244410f1f: mpa-equivalence on /ooo. The tab, navigated there, filled its three out-of-order
// holes; the MPA check's fresh load had its batch of holes refused by buggify's `batch.refused` (a
// 503), so it kept its fallbacks. Buggify now fails at most two of a document's tries, so the fresh
// load's holes answer on a later try: a sim bug, not the runtime's (test/lost-answers.node.test.ts).
// Pinned as that ordering once a fork mixed its name into its parent's key (#2962); its seed no
// longer reached it on main before that (1000067438 fired no `batch.refused`).
// (Skipped without `OGYGIA_RULES=1 VITE_SIM_BUILD=v1 vite build` in apps/palaestra.)
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { signature } from '../../src/ci.ts';
import { run, type Plan } from '../../src/cli.ts';

const built = existsSync(
	fileURLToPath(
		new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url)
	)
);

const PLAN: Plan = {
	actions: [
		{ kind: 'goto', tab: 0, path: '/' },
		{ kind: 'click', tab: 0, nth: 0, names: ['link /ooo'] }
	]
};

describe.skipIf(!built)('found: a reference load whose batch buggify refused', () => {
	it("seed 6 finds no MPA difference on /ooo: the fresh load's holes answer after a refused batch", async () => {
		const r = await run(6, PLAN.actions.length, Infinity, undefined, PLAN);
		expect(r.missed, 'the case it is for: the click to /ooo').toEqual([]);
		expect(
			r.buggified.some((b) => b.startsWith('batch.refused')),
			'the case it is for'
		).toBe(true);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '5244410f1f')).toEqual(
			[]
		);
	}, 120_000);
});
