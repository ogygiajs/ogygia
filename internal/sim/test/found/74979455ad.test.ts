// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000051851, 40 actions, faults: drop,redirect).
// Signature 74979455ad: ssr-hydrate. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 74979455ad', () => {
	it('seed 1000051851 no longer finds ssr-hydrate 74979455ad', async () => {
		const r = await run(1000051851, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '74979455ad')).toEqual([]);
	}, 120_000);
});
