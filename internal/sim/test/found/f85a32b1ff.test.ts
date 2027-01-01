// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000201686, 40 actions, faults: delay,tamper).
// Signature f85a32b1ff: mpa-equivalence. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: f85a32b1ff', () => {
	it('seed 1000201686 no longer finds mpa-equivalence f85a32b1ff', async () => {
		const r = await run(1000201686, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === 'f85a32b1ff')).toEqual([]);
	}, 120_000);
});
