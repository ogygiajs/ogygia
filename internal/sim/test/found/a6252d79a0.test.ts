// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000054654, 40 actions, faults: delay,tamper).
// Signature a6252d79a0: stuck. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: a6252d79a0', () => {
	it('seed 1000054654 no longer finds stuck a6252d79a0', async () => {
		const r = await run(1000054654, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === 'a6252d79a0')).toEqual([]);
	}, 120_000);
});
