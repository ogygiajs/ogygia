// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000206082, 40 actions, faults: reorder,tamper,redirect,stall).
// Signature 23a0095d5b: mpa-equivalence. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 23a0095d5b', () => {
	it('seed 1000206082 no longer finds mpa-equivalence 23a0095d5b', async () => {
		const r = await run(1000206082, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '23a0095d5b')).toEqual([]);
	}, 120_000);
});
