// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000054714, 40 actions, faults: reorder,cut).
// Signature e69114035f: leak. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: e69114035f', () => {
	it('seed 1000054714 no longer finds leak e69114035f', async () => {
		const r = await run(1000054714, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === 'e69114035f')).toEqual([]);
	}, 120_000);
});
