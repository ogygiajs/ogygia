// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000075779, 40 actions, faults: duplicate,redirect).
// Signature e47925b226: empty-region. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: e47925b226', () => {
	it('seed 1000075779 no longer finds empty-region e47925b226', async () => {
		const r = await run(1000075779, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === 'e47925b226')).toEqual([]);
	}, 120_000);
});
