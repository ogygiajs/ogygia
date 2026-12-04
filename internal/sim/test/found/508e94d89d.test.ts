// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000048834, 40 actions, faults: reorder,cut,tamper).
// Signature 508e94d89d: ssr-hydrate. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 508e94d89d', () => {
	it('seed 1000048834 no longer finds ssr-hydrate 508e94d89d', async () => {
		const r = await run(1000048834, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '508e94d89d')).toEqual([]);
	}, 120_000);
});
