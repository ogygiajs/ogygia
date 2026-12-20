// FOUND BY THE SIMULATOR (#2742 to #2747, #2755, #2756), right after the palaestra's /empty-region
// pages came (#2732, #2749): the oracles were wrong, not the page. Those pages hold regions whose
// component draws nothing (until it wakes, or ever), and the region oracle called each of them a
// region that never showed: in a tab behind (no frame, so a `visible` wake waits), on a page where
// only a press wakes one, or awake on purpose with nothing to draw. Each plan here is one of those
// orderings, kept: a seed drew each once, and since a fork mixes its name into its parent's key
// (#2962) the plan pins it. Without the region oracle's `data-sim-empty` exemption (src/oracles.ts
// `regions_show`) each says empty-region. And a changed byte in a document's
// `data-ogygia-empty-style` made the rules oracle say the page had no empty-region style (seed
// 1000075678); no seed of a plan changed that byte within the search after #2962, so that case
// changes it by hand, as test/leak-changed-answer.node.test.ts does. (Skipped without
// `OGYGIA_RULES=1 VITE_SIM_BUILD=v1 vite build` in apps/palaestra.) The root /empty-region page was
// left unmarked (#2779): its region, in a tab opened behind, waits on `visible` with nothing drawn.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run, type Plan } from '../../src/cli.ts';
import { page_rules } from '../../src/oracles.ts';
import { World } from '../../src/world.ts';

const OUTPUT = fileURLToPath(
	new URL('../../../../apps/palaestra/.svelte-kit/output', import.meta.url)
);
const built = existsSync(`${OUTPUT}/server/index.js`);

describe.skipIf(!built)('found: regions empty by design', () => {
	it.each([
		[1, '/empty-region/slot', 'two regions that wake when seen, in a tab opened behind'],
		[1, '/empty-region/last', 'a region last on a long page, in a tab opened behind']
	])(
		'seed %i, %s: %s',
		async (seed, path) => {
			const plan: Plan = {
				actions: [
					{ kind: 'goto', tab: 0, path: '/' },
					{ kind: 'background', path }
				]
			};
			const res = await run(seed, plan.actions.length, Infinity, undefined, plan);
			expect(res.missed, 'the case it is for: the tab opened behind').toEqual([]);
			expect(res.broken.map((b) => `${b.oracle}: ${b.detail}`)).toEqual([]);
		},
		300_000
	);

	it('seed 1, /empty-region/flex: two regions only a press wakes', async () => {
		const plan: Plan = { actions: [{ kind: 'goto', tab: 0, path: '/empty-region/flex' }] };
		const res = await run(1, plan.actions.length, Infinity, undefined, plan);
		expect(res.missed, 'the case it is for: the load of /empty-region/flex').toEqual([]);
		expect(res.broken.map((b) => `${b.oracle}: ${b.detail}`)).toEqual([]);
	}, 300_000);

	it("a changed byte in the empty-region style's marker is the network's, not a missing style", async () => {
		const world = await World.make({ seed: 1, builds: [{ id: 'v1', output: OUTPUT }] });
		try {
			const tab = world.tab(world.visitor('v'));
			await world.go(tab, 'goto', '/shared-page-module');
			await world.quiesce();
			const doc = tab.page.mainFrame.document as unknown as Document;
			const style = doc.head.querySelector('style[data-ogygia-empty-style]');
			expect(style, 'the page sent its empty-region style').not.toBeNull();
			style!.removeAttribute('data-ogygia-empty-style');
			style!.setAttribute('data-ogygia-empty-stylg', '');
			const own = world.network.exchanges.find((e) => e.from === tab.realm);
			own!.tampered = true;
			expect(
				page_rules(tab)?.detail,
				'the case it is for: the rule reads the marker as gone'
			).toContain('rule_empty_region_style');
			expect(page_rules(tab, world)).toBeNull();
		} finally {
			await world.end();
		}
	}, 300_000);

	it('a region that wakes when seen, in a tab opened behind (/empty-region)', async () => {
		const plan: Plan = {
			actions: [
				{ kind: 'goto', tab: 0, path: '/' },
				{ kind: 'background', path: '/empty-region' }
			]
		};
		const res = await run(11, 2, Infinity, undefined, plan);
		expect(res.broken.map((b) => `${b.oracle}: ${b.detail}`)).toEqual([]);
	}, 300_000);
});
