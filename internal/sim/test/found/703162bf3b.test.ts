// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000181558, 40 actions, faults: reorder,drop,redirect,stall).
// Signature 703162bf3b: outage-recovery. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 703162bf3b', () => {
	it('seed 1000181558 no longer finds outage-recovery 703162bf3b', async () => {
		const r = await run(1000181558, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '703162bf3b')).toEqual([]);
	}, 120_000);
});
