// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000053547, 40 actions, faults: drop,stall).
// Signature 03f7878ccf: leak. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 03f7878ccf', () => {
	it('seed 1000053547 no longer finds leak 03f7878ccf', async () => {
		const r = await run(1000053547, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '03f7878ccf')).toEqual([]);
	}, 120_000);
});
