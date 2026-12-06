// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000061256, 40 actions, faults: duplicate).
// Signature b5f718d99a: cache-isolation. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: b5f718d99a', () => {
	it('seed 1000061256 no longer finds cache-isolation b5f718d99a', async () => {
		const r = await run(1000061256, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === 'b5f718d99a')).toEqual([]);
	}, 120_000);
});
