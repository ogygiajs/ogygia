// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000038402, 40 actions, faults: delay,tamper).
// Signature 7a09309b1d: page-errors. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 7a09309b1d', () => {
	it('seed 1000038402 no longer finds page-errors 7a09309b1d', async () => {
		const r = await run(1000038402, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '7a09309b1d')).toEqual([]);
	}, 120_000);
});
