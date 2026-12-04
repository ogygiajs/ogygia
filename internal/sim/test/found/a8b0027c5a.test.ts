// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000049596, 40 actions, faults: delay,reorder,drop,duplicate,redirect,stall).
// Signature a8b0027c5a: ssr-hydrate. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: a8b0027c5a', () => {
	it('seed 1000049596 no longer finds ssr-hydrate a8b0027c5a', async () => {
		const r = await run(1000049596, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === 'a8b0027c5a')).toEqual([]);
	}, 120_000);
});
