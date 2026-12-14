// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000105701, 40 actions, faults: delay,reorder,cut,tamper,redirect,stall).
// Signature a7b70d3051: rules. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: a7b70d3051', () => {
	it('seed 1000105701 no longer finds rules a7b70d3051', async () => {
		const r = await run(1000105701, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === 'a7b70d3051')).toEqual([]);
	}, 120_000);
});
