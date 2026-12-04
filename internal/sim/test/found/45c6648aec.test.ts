// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000049630, 40 actions, faults: delay,reorder,drop,duplicate,redirect).
// Signature 45c6648aec: ssr-hydrate. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 45c6648aec', () => {
	it('seed 1000049630 no longer finds ssr-hydrate 45c6648aec', async () => {
		const r = await run(1000049630, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '45c6648aec')).toEqual([]);
	}, 120_000);
});
