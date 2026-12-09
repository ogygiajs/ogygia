// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000076202, 40 actions, faults: reorder,drop,cut,tamper,redirect).
// Signature 8414c3e8b1: empty-region. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 8414c3e8b1', () => {
	it('seed 1000076202 no longer finds empty-region 8414c3e8b1', async () => {
		const r = await run(1000076202, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '8414c3e8b1')).toEqual([]);
	}, 120_000);
});
