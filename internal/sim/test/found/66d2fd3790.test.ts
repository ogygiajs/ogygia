// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000202392, 40 actions, faults: delay,reorder,tamper,redirect).
// Signature 66d2fd3790: mpa-equivalence. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 66d2fd3790', () => {
	it('seed 1000202392 no longer finds mpa-equivalence 66d2fd3790', async () => {
		const r = await run(1000202392, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '66d2fd3790')).toEqual([]);
	}, 120_000);
});
