// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000159126, 40 actions, faults: reorder,duplicate).
// Signature e48ab5ee55: stuck. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: e48ab5ee55', () => {
	it('seed 1000159126 no longer finds stuck e48ab5ee55', async () => {
		const r = await run(1000159126, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === 'e48ab5ee55')).toEqual([]);
	}, 120_000);
});
