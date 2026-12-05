// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000054688, 40 actions, faults: cut,tamper,stall).
// Signature 60c6ecb4a9: rules. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 60c6ecb4a9', () => {
	it('seed 1000054688 no longer finds rules 60c6ecb4a9', async () => {
		const r = await run(1000054688, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '60c6ecb4a9')).toEqual([]);
	}, 120_000);
});
