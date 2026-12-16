// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000113374, 40 actions, faults: none).
// Signature a5e77f94f1: stuck. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: a5e77f94f1', () => {
	it('seed 1000113374 no longer finds stuck a5e77f94f1', async () => {
		const r = await run(1000113374, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === 'a5e77f94f1')).toEqual([]);
	}, 120_000);
});
