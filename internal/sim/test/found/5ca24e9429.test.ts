// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000021113, 40 actions, faults: reorder,duplicate,tamper,stall).
// Signature 5ca24e9429: islands-wake. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 5ca24e9429', () => {
	it('seed 1000021113 no longer finds islands-wake 5ca24e9429', async () => {
		const r = await run(1000021113, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '5ca24e9429')).toEqual([]);
	}, 120_000);
});
