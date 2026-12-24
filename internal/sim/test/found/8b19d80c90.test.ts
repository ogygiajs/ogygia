// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000159274, 40 actions, faults: reorder,duplicate,stall).
// Signature 8b19d80c90: islands-wake. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 8b19d80c90', () => {
	it('seed 1000159274 no longer finds islands-wake 8b19d80c90', async () => {
		const r = await run(1000159274, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '8b19d80c90')).toEqual([]);
	}, 120_000);
});
