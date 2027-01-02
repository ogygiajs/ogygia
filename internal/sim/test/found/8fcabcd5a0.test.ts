// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000204979, 40 actions, faults: reorder,tamper,stall).
// Signature 8fcabcd5a0: waste. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 8fcabcd5a0', () => {
	it('seed 1000204979 no longer finds waste 8fcabcd5a0', async () => {
		const r = await run(1000204979, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '8fcabcd5a0')).toEqual([]);
	}, 120_000);
});
