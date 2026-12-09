// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000075174, 40 actions, faults: delay,reorder,duplicate,cut,tamper,redirect,stall).
// Signature 8cb91f55e7: waste. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 8cb91f55e7', () => {
	it('seed 1000075174 no longer finds waste 8cb91f55e7', async () => {
		const r = await run(1000075174, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '8cb91f55e7')).toEqual([]);
	}, 120_000);
});
