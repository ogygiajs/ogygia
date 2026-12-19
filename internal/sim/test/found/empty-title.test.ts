// FOUND BY THE SIMULATOR (seed 4, no network faults): after client navigations, a page whose server
// HTML has no <title> shows an empty <title> element in its head, which a fresh load of the same URL
// does not have. The router sets `document.title = doc.title` (packages/core/src/runtime/router-nav.ts),
// and setting `document.title` creates a <title> when there is none (the HTML spec; browsers do it
// too). The page should equal a fresh hard load. Pinned once a fork mixed its name into its parent's
// key (#2962): a click from /bench-cms/holes to a path with no route, whose error page has no <title>.
// (#786; skipped without `OGYGIA_RULES=1 vite build` in apps/palaestra.)
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run, type Plan } from '../../src/cli.ts';

const OUTPUT = fileURLToPath(
	new URL('../../../../apps/palaestra/.svelte-kit/output', import.meta.url)
);
const built = existsSync(`${OUTPUT}/server/index.js`);

const PLAN: Plan = {
	actions: [
		{ kind: 'goto', tab: 0, path: '/bench-cms/holes' },
		{ kind: 'click', tab: 0, nth: 58, names: ['link /bench-cms/holes/top/5/8'] }
	]
};

describe.skipIf(!built)('found: empty title', () => {
	it('a page with no <title> keeps none after a client navigation to it (seed 1)', async () => {
		const res = await run(1, PLAN.actions.length, Infinity, undefined, PLAN);
		expect(res.missed, 'the case it is for: the click to the page with no <title>').toEqual([]);
		expect(res.broken.map((b) => `${b.oracle}: ${b.detail}`)).toEqual([]);
	}, 300_000);
});
