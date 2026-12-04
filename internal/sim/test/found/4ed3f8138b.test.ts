// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000047076, 40 actions, faults: delay,drop,duplicate,cut,tamper,redirect).
// Signature 4ed3f8138b: ssr-hydrate. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 4ed3f8138b', () => {
	it('seed 1000047076 no longer finds ssr-hydrate 4ed3f8138b', async () => {
		const r = await run(1000047076, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '4ed3f8138b')).toEqual([]);
	}, 120_000);
});
