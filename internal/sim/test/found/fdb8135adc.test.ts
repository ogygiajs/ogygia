// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000023532, 40 actions, faults: reorder,stall).
// Signature fdb8135adc: islands-wake. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: fdb8135adc', () => {
	it('seed 1000023532 no longer finds islands-wake fdb8135adc', async () => {
		const r = await run(1000023532, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === 'fdb8135adc')).toEqual([]);
	}, 120_000);
});
