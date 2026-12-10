// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000082486, 40 actions, faults: delay,reorder,duplicate,redirect).
// Signature d8004d01a3: empty-region. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: d8004d01a3', () => {
	it('seed 1000082486 no longer finds empty-region d8004d01a3', async () => {
		const r = await run(1000082486, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === 'd8004d01a3')).toEqual([]);
	}, 120_000);
});
