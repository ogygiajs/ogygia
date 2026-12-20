// FOUND BY THE SIMULATOR (seed 4, no network faults): after client navigations, a page whose server
// HTML has no <title> shows an empty <title> element in its head, which a fresh load of the same URL
// does not have. The router sets `document.title = doc.title` (packages/core/src/runtime/router-nav.ts),
// and setting `document.title` creates a <title> when there is none (the HTML spec; browsers do it
// too). The page should equal a fresh hard load. Pinned once a fork mixed its name into its parent's
// key (#2962): the first page's client navigation to /ooo, whose server HTML has no <title>. With
// `adopt_title` setting `document.title` whatever the next page holds, /ooo gets an empty <title>.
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
	actions: [{ kind: 'click', tab: 0, nth: 0, names: ['link /ooo'] }]
};

describe.skipIf(!built)('found: empty title', () => {
	it('a page with no <title> keeps none after a client navigation to it (seed 1)', async () => {
		const at: Array<{ path: string; documents: number; titles: number }> = [];
		const res = await run(
			1,
			PLAN.actions.length,
			Infinity,
			async (_, v) => {
				for (const t of v.tabs) {
					const doc = t.page.mainFrame.document as unknown as Document;
					const path = new URL(t.page.mainFrame.url).pathname;
					at.push({ path, documents: t.documents, titles: doc.querySelectorAll('title').length });
				}
			},
			PLAN
		);
		expect(res.missed, 'the case it is for: the click to the page with no <title>').toEqual([]);
		expect(at, 'the case it is for: a client navigation to /ooo').toEqual([
			expect.objectContaining({ path: '/ooo', documents: 1 })
		]);
		expect(at[0].titles).toBe(0);
		expect(res.broken.map((b) => `${b.oracle}: ${b.detail}`)).toEqual([]);
	}, 300_000);
});
