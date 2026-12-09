// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000076139, 40 actions, faults: reorder,duplicate,redirect,stall).
// Signature 53876e20d2: empty-region. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 53876e20d2', () => {
	it('seed 1000076139 no longer finds empty-region 53876e20d2', async () => {
		const r = await run(1000076139, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '53876e20d2')).toEqual([]);
	}, 120_000);
});
