// FOUND BY THE SIMULATOR (#2742 to #2747, #2755, #2756), right after the palaestra's /empty-region
// pages came (#2732, #2749): the oracles were wrong, not the page. Those pages hold regions whose
// component draws nothing (until it wakes, or ever), and the region oracle called each of them a
// region that never showed: in a tab behind (no frame, so a `visible` wake waits), on a page where
// only a press wakes one, or awake on purpose with nothing to draw. And a changed byte in a
// document's `data-ogygia-empty-style` made the rules oracle say the page had no empty-region style
// (seed 1000075678). Each seed here is one of those orderings, kept. (Skipped without
// `OGYGIA_RULES=1 VITE_SIM_BUILD=v1 vite build` in apps/palaestra.) The root /empty-region page was
// left unmarked (#2779): its region, in a tab opened behind, waits on `visible` with nothing drawn.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run, type Plan } from '../../src/cli.ts';

const OUTPUT = fileURLToPath(
	new URL('../../../../apps/palaestra/.svelte-kit/output', import.meta.url)
);
const built = existsSync(`${OUTPUT}/server/index.js`);

describe.skipIf(!built)('found: regions empty by design', () => {
	it.each([
		[1000077935, 3, 'two regions that wake when seen, in a tab opened behind (/empty-region/slot)'],
		[1000075674, 3, 'a region last on a long page, in a tab opened behind (/empty-region/last)'],
		[1000075682, 24, 'two regions only a press wakes (/empty-region/flex)'],
		[1000075678, 16, "a changed byte in the empty-region style's marker (/shared-page-module)"]
	])(
		'seed %i, %i actions: %s',
		async (seed, steps) => {
			const res = await run(seed, steps);
			expect(res.broken.map((b) => `${b.oracle}: ${b.detail}`)).toEqual([]);
		},
		300_000
	);

	it('a region that wakes when seen, in a tab opened behind (/empty-region)', async () => {
		const plan: Plan = {
			actions: [
				{ kind: 'goto', tab: 0, path: '/' },
				{ kind: 'background', path: '/empty-region' }
			]
		};
		const res = await run(1000075656, 2, Infinity, undefined, plan);
		expect(res.broken.map((b) => `${b.oracle}: ${b.detail}`)).toEqual([]);
	}, 300_000);
});
