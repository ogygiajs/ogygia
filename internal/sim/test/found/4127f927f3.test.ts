// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000020058, 40 actions, faults: none).
// Signature 4127f927f3: crash. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 4127f927f3', () => {
	it('seed 1000020058 no longer finds crash 4127f927f3', async () => {
		const r = await run(1000020058, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '4127f927f3')).toEqual([]);
	}, 120_000);
});
