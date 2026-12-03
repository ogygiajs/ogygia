// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000044711, 40 actions, faults: reorder,drop,duplicate,cut,tamper).
// Signature 57745c728a: rules. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 57745c728a', () => {
	it('seed 1000044711 no longer finds rules 57745c728a', async () => {
		const r = await run(1000044711, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '57745c728a')).toEqual([]);
	}, 120_000);
});
