// FOUND BY THE SIMULATOR (seed 1000061256, 40 steps): a tab with no cookie loaded /server-shared-cache,
// a page its load marks `public, s-maxage`, and the CDN served that copy to a tab holding a locale
// cookie. The page reads no cookie, and the origin's answer to the second tab differed only in its
// per-response mark, so the copy is the same bytes for everyone: the cache-isolation oracle called
// every hit across cookies a leak. (#2569; skipped without `OGYGIA_RULES=1 VITE_SIM_BUILD=v1 vite
// build` in apps/palaestra.)
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.ts';

const OUTPUT = fileURLToPath(
	new URL('../../../../apps/palaestra/.svelte-kit/output', import.meta.url)
);
const built = existsSync(`${OUTPUT}/server/index.js`);

describe.skipIf(!built)('found: a public page across cookies', () => {
	it('a public page the same for every visitor is served to another cookie with no leak (seed 1000061256)', async () => {
		const res = await run(1000061256, 40);
		expect(res.broken.map((b) => `${b.oracle}: ${b.detail}`)).toEqual([]);
	}, 300_000);
});
