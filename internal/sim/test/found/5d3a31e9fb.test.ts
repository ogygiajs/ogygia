// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000055093, 40 actions, faults: duplicate,stall).
// Signature 5d3a31e9fb: leak. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 5d3a31e9fb', () => {
	it('seed 1000055093 no longer finds leak 5d3a31e9fb', async () => {
		const r = await run(1000055093, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '5d3a31e9fb')).toEqual([]);
	}, 120_000);
});
