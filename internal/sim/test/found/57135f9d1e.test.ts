// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000084397, 40 actions, faults: reorder).
// Signature 57135f9d1e: empty-region. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 57135f9d1e', () => {
	it('seed 1000084397 no longer finds empty-region 57135f9d1e', async () => {
		const r = await run(1000084397, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '57135f9d1e')).toEqual([]);
	}, 120_000);
});
