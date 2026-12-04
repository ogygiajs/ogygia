// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000048383, 40 actions, faults: delay,reorder,drop).
// Signature 7dd4145620: ssr-hydrate. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 7dd4145620', () => {
	it('seed 1000048383 no longer finds ssr-hydrate 7dd4145620', async () => {
		const r = await run(1000048383, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '7dd4145620')).toEqual([]);
	}, 120_000);
});
