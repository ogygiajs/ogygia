// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000082599, 40 actions, faults: delay,reorder).
// Signature 87e19c79a8: empty-region. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 87e19c79a8', () => {
	it('seed 1000082599 no longer finds empty-region 87e19c79a8', async () => {
		const r = await run(1000082599, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '87e19c79a8')).toEqual([]);
	}, 120_000);
});
