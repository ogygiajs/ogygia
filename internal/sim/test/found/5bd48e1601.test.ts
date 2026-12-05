// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000055385, 40 actions, faults: duplicate,cut,tamper,stall).
// Signature 5bd48e1601: leak. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 5bd48e1601', () => {
	it('seed 1000055385 no longer finds leak 5bd48e1601', async () => {
		const r = await run(1000055385, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '5bd48e1601')).toEqual([]);
	}, 120_000);
});
