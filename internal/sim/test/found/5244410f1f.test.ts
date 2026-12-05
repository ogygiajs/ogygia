// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000056287, 40 actions, faults: delay,tamper).
// Signature 5244410f1f: mpa-equivalence. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 5244410f1f', () => {
	it('seed 1000056287 no longer finds mpa-equivalence 5244410f1f', async () => {
		const r = await run(1000056287, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '5244410f1f')).toEqual([]);
	}, 120_000);
});
