// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000064890, 40 actions, faults: delay,cut,stall).
// Signature 7893ef3ac0: islands-wake. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 7893ef3ac0', () => {
	it('seed 1000064890 no longer finds islands-wake 7893ef3ac0', async () => {
		const r = await run(1000064890, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '7893ef3ac0')).toEqual([]);
	}, 120_000);
});
