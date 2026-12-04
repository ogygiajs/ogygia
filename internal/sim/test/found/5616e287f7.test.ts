// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000047087, 40 actions, faults: delay,reorder,drop,duplicate,redirect).
// Signature 5616e287f7: ssr-hydrate. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 5616e287f7', () => {
	it('seed 1000047087 no longer finds ssr-hydrate 5616e287f7', async () => {
		const r = await run(1000047087, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '5616e287f7')).toEqual([]);
	}, 120_000);
});
