// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000078442, 40 actions, faults: delay,redirect).
// Signature 9645a594b3: waste. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 9645a594b3', () => {
	it('seed 1000078442 no longer finds waste 9645a594b3', async () => {
		const r = await run(1000078442, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '9645a594b3')).toEqual([]);
	}, 120_000);
});
