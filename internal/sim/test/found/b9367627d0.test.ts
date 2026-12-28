// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000179597, 40 actions, faults: reorder,redirect,stall).
// Signature b9367627d0: islands-wake. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: b9367627d0', () => {
	it('seed 1000179597 no longer finds islands-wake b9367627d0', async () => {
		const r = await run(1000179597, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === 'b9367627d0')).toEqual([]);
	}, 120_000);
});
