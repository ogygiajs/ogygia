// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000047589, 40 actions, faults: reorder,drop,redirect).
// Signature bec3420283: ssr-hydrate. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: bec3420283', () => {
	it('seed 1000047589 no longer finds ssr-hydrate bec3420283', async () => {
		const r = await run(1000047589, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === 'bec3420283')).toEqual([]);
	}, 120_000);
});
