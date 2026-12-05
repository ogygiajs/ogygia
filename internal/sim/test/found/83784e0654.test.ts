// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000055102, 40 actions, faults: cut,tamper).
// Signature 83784e0654: leak. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 83784e0654', () => {
	it('seed 1000055102 no longer finds leak 83784e0654', async () => {
		const r = await run(1000055102, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '83784e0654')).toEqual([]);
	}, 120_000);
});
