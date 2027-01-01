// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000201953, 40 actions, faults: duplicate,redirect).
// Signature 73b337829a: mpa-equivalence. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 73b337829a', () => {
	it('seed 1000201953 no longer finds mpa-equivalence 73b337829a', async () => {
		const r = await run(1000201953, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '73b337829a')).toEqual([]);
	}, 120_000);
});
