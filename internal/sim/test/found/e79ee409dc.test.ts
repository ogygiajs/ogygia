// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000021961, 40 actions, faults: stall).
// Signature e79ee409dc: islands-wake. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: e79ee409dc', () => {
	it('seed 1000021961 no longer finds islands-wake e79ee409dc', async () => {
		const r = await run(1000021961, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === 'e79ee409dc')).toEqual([]);
	}, 120_000);
});
