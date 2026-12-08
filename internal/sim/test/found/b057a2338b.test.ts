// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000072228, 40 actions, faults: cut,stall).
// Signature b057a2338b: waste. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: b057a2338b', () => {
	it('seed 1000072228 no longer finds waste b057a2338b', async () => {
		const r = await run(1000072228, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === 'b057a2338b')).toEqual([]);
	}, 120_000);
});
