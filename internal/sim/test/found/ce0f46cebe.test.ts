// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000024227, 40 actions, faults: tamper,stall).
// Signature ce0f46cebe: islands-wake. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: ce0f46cebe', () => {
	it('seed 1000024227 no longer finds islands-wake ce0f46cebe', async () => {
		const r = await run(1000024227, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === 'ce0f46cebe')).toEqual([]);
	}, 120_000);
});
