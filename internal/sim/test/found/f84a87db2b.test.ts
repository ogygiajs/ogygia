// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000094212, 40 actions, faults: cut,tamper).
// Signature f84a87db2b: stuck. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: f84a87db2b', () => {
	it('seed 1000094212 no longer finds stuck f84a87db2b', async () => {
		const r = await run(1000094212, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === 'f84a87db2b')).toEqual([]);
	}, 120_000);
});
