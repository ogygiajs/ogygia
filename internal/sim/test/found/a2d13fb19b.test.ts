// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000047783, 40 actions, faults: drop,cut).
// Signature a2d13fb19b: ssr-hydrate. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: a2d13fb19b', () => {
	it('seed 1000047783 no longer finds ssr-hydrate a2d13fb19b', async () => {
		const r = await run(1000047783, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === 'a2d13fb19b')).toEqual([]);
	}, 120_000);
});
