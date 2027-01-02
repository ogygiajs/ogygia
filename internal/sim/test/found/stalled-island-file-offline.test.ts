// FOUND BY THE ALWAYS-ON SIMULATOR (#2231, and #2237, #2244, #2246, #2247, #2251 closed into it):
// an island's file comes with its head on time and its body stalled, and its tab goes offline. The
// device lost its connection, so the body breaks off then, and the island's code fails while the
// browser says it is offline: the region waits for `online` and loads again. The sim delivered that
// break only once the stall would have ended (10 to 40 s on), after the tab was back online and
// off the wire: the region still waited on its import, and was judged asleep. Each seed below is one
// of those runs: a load, then the tab offline and back. Pinned as that ordering once a fork mixed its
// name into its parent's key (#2962); three of the six old seeds no longer went offline mid-wake on
// main before that (and seed 48 once the page it loads changed: 205 stands for it). With the offline
// break queued behind the stall again (src/network.ts `stop`), each seed's wake never fails offline.
// (Skipped without the app built for the simulator.)
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run, type Plan } from '../../src/cli.ts';

const built = existsSync(
	fileURLToPath(
		new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url)
	)
);

const PLAN: Plan = {
	actions: [
		{ kind: 'goto', tab: 0, path: '/' },
		{ kind: 'offline', tab: 0 },
		{ kind: 'online', tab: 0 }
	]
};

describe.skipIf(!built)('found: an island file stalled midway as its tab goes offline', () => {
	it.each([19, 69, 72, 205])(
		'seed %i: the island wakes once the tab is back online',
		async (seed) => {
			const r = await run(seed, PLAN.actions.length, Infinity, undefined, PLAN);
			expect(
				r.coverage.steps['wake: waking -> offline'] ?? 0,
				'the case it is for: a wake failed offline'
			).toBeGreaterThan(0);
			expect(r.broken.filter((b) => b.oracle === 'islands-wake')).toEqual([]);
		},
		120_000
	);
});
