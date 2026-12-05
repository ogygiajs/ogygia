// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000054596, 40 actions, faults: reorder,cut).
// Signature c29e8b4606: leak. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: c29e8b4606', () => {
	it('seed 1000054596 no longer finds leak c29e8b4606', async () => {
		const r = await run(1000054596, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === 'c29e8b4606')).toEqual([]);
	}, 120_000);
});
