// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000046536, 40 actions, faults: delay,reorder,redirect).
// Signature c3fbe00e09: page-errors. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: c3fbe00e09', () => {
	it('seed 1000046536 no longer finds page-errors c3fbe00e09', async () => {
		const r = await run(1000046536, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === 'c3fbe00e09')).toEqual([]);
	}, 120_000);
});
