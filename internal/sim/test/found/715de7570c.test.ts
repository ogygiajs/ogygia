// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000204050, 40 actions, faults: delay,reorder,drop,duplicate,tamper,redirect).
// Signature 715de7570c: mpa-equivalence. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 715de7570c', () => {
	it('seed 1000204050 no longer finds mpa-equivalence 715de7570c', async () => {
		const r = await run(1000204050, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '715de7570c')).toEqual([]);
	}, 120_000);
});
