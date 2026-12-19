// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000135489, 40 actions, faults: cut,tamper,redirect,stall).
// Signature 6154a53444: islands-wake. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 6154a53444', () => {
	it('seed 1000135489 no longer finds islands-wake 6154a53444', async () => {
		const r = await run(1000135489, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '6154a53444')).toEqual([]);
	}, 120_000);
});
