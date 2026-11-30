// FOUND BY THE ALWAYS-ON SIMULATOR (#2231, and #2237, #2244, #2246, #2247, #2251 closed into it):
// an island's file comes with its head on time and its body stalled, and its tab goes offline. The
// device lost its connection, so the body breaks off then, and the island's code fails while the
// browser says it is offline: the region waits for `online` and loads again. The sim delivered that
// break only once the stall would have ended (10 to 40 s on), after the tab was back online and
// off the wire: the region still waited on its import, and was judged asleep. Each seed below is one
// of those runs. (Skipped without the app built for the simulator.)
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';

const built = existsSync(
	fileURLToPath(
		new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url)
	)
);

describe.skipIf(!built)('found: an island file stalled midway as its tab goes offline', () => {
	it.each([1000012883, 1000015856, 1000021113, 1000021961, 1000023532, 1000024227])(
		'seed %i: the island wakes once the tab is back online',
		async (seed) => {
			const r = await run(seed, 40);
			expect(r.broken.filter((b) => b.oracle === 'islands-wake')).toEqual([]);
		},
		120_000
	);
});
