// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000053611, 40 actions, faults: reorder,drop,cut,stall).
// Signature b770198b9a: ssr-hydrate. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: b770198b9a', () => {
	it('seed 1000053611 no longer finds ssr-hydrate b770198b9a', async () => {
		const r = await run(1000053611, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === 'b770198b9a')).toEqual([]);
	}, 120_000);
});
