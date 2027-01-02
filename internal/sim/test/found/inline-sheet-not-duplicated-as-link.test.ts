// FOUND BY THE SIMULATOR (seeds 1000204050 and 1000204170, 40 actions; #3386). A full load inlines a
// region sheet as `<style data-ogygia-region-css="HREF">`, while a router answer seals and links it
// as `<link rel="stylesheet" href="HREF" data-ogygia-region-css>`. On a client navigation to
// /lab/deep/x the head kept the inlined style and added the link, so the tab had two region sheets
// for one file where a fresh load has one (mpa-equivalence).
// (Needs the app built for the simulator; skipped otherwise.)
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const APP = fileURLToPath(new URL('../../../../apps/palaestra', import.meta.url));
const ready = ['/.svelte-kit/sim-builds/v1', '/.svelte-kit/output'].some((b) =>
	existsSync(`${APP}${b}/server/index.js`)
);

describe.skipIf(!ready)(
	'found: a region sheet already inlined is not duplicated as a link (#3386)',
	() => {
		it.each([1000204050, 1000204170])(
			'seed %i: /lab/deep/x after a client navigation has one region sheet per file, as a fresh load does',
			async (seed) => {
				process.env.SIM_APP = APP;
				const { run } = await import('../../src/cli.ts');
				let inlined = 0;
				const res = await run(seed, 40, Infinity, async (_world, v) => {
					const tab = v.tabs.find((t) => new URL(t.page.mainFrame.url).pathname === '/lab/deep/x');
					if (tab === undefined) return;
					const doc = tab.page.mainFrame.document as unknown as Document;
					inlined = doc.head.querySelectorAll('style[data-ogygia-region-css]').length;
				});
				expect(
					inlined,
					'the case it is for: the tab at /lab/deep/x has an inlined region sheet'
				).toBeGreaterThan(0);
				expect(
					res.broken.filter((b) => b.oracle === 'mpa-equivalence').map((b) => b.detail)
				).toEqual([]);
			},
			300_000
		);
	}
);
