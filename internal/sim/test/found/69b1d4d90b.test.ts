// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000204680, 40 actions, faults: cut,redirect).
// Signature 69b1d4d90b: waste. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 69b1d4d90b', () => {
	it('seed 1000204680 no longer finds waste 69b1d4d90b', async () => {
		const r = await run(1000204680, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '69b1d4d90b')).toEqual([]);
	}, 120_000);
});
