// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000164492, 40 actions, faults: duplicate,tamper,redirect).
// Signature f7ca9b36fa: page-errors. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: f7ca9b36fa', () => {
	it('seed 1000164492 no longer finds page-errors f7ca9b36fa', async () => {
		const r = await run(1000164492, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === 'f7ca9b36fa')).toEqual([]);
	}, 120_000);
});
