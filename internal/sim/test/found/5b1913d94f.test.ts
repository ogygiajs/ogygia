// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000177934, 40 actions, faults: reorder,duplicate,tamper,redirect,stall).
// Signature 5b1913d94f: islands-wake. Written by src/ci.ts; shrink it by hand, then say the behaviour in its name.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';
import { signature } from '../../src/ci.ts';

const built = existsSync(
	fileURLToPath(new URL('../../../../apps/palaestra/.svelte-kit/output/server/index.js', import.meta.url))
);

describe.skipIf(!built)('found: 5b1913d94f', () => {
	it('seed 1000177934 no longer finds islands-wake 5b1913d94f', async () => {
		const r = await run(1000177934, 40);
		expect(r.broken.filter((b) => b.oracle !== 'known' && signature(b) === '5b1913d94f')).toEqual([]);
	}, 120_000);
});
