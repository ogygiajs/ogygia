// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000051413, 40 actions, faults: delay,duplicate,cut).
// Signature 7576335ddd: ssr-hydrate. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 7576335ddd', () => {
	it('seed 1000051413 no longer finds ssr-hydrate 7576335ddd', async () => {
		const r = await run(1000051413, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '7576335ddd')).toEqual([]);
	}, 120_000);
});
