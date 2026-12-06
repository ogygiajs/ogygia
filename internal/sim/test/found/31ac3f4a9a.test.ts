// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000059773, 40 actions, faults: redirect).
// Signature 31ac3f4a9a: islands-wake. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 31ac3f4a9a', () => {
	it('seed 1000059773 no longer finds islands-wake 31ac3f4a9a', async () => {
		const r = await run(1000059773, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '31ac3f4a9a')).toEqual([]);
	}, 120_000);
});
