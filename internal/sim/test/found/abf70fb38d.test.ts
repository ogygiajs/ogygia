// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000082472, 40 actions, faults: duplicate,tamper,redirect).
// Signature abf70fb38d: empty-region. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: abf70fb38d', () => {
	it('seed 1000082472 no longer finds empty-region abf70fb38d', async () => {
		const r = await run(1000082472, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === 'abf70fb38d')).toEqual([]);
	}, 120_000);
});
