// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000082508, 40 actions, faults: delay,reorder,drop,tamper).
// Signature d3308f31a9: waste. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: d3308f31a9', () => {
	it('seed 1000082508 no longer finds waste d3308f31a9', async () => {
		const r = await run(1000082508, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === 'd3308f31a9')).toEqual([]);
	}, 120_000);
});
