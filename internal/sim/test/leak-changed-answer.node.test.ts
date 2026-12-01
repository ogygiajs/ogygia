// A page answer with a byte changed on the way (the `tamper` fault) is other markup: a visit made
// from it may hold more elements than the visit before, which is the network's doing, not a visit
// that kept something (palaestra seed 1000015686, #2236). Only that visit is set aside, wherever its
// answer was fetched (on the click, or before it, warmed on a hover): the visits made from answers
// that came whole are judged as before. Needs the palaestra build.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Tab } from '../src/browser.ts';
import { Leaks } from '../src/oracles.ts';
import { World } from '../src/world.ts';

const OUTPUT = fileURLToPath(
	new URL('../../../apps/palaestra/.svelte-kit/output', import.meta.url)
);
const built = existsSync(`${OUTPUT}/server/index.js`);

const doc = (tab: Tab): Document => tab.page.mainFrame.document as unknown as Document;

/** Goes to /router-history, then to its fragments page and back `trips` times, judging each visit;
 *  `back(visit)` runs once each visit back is at rest, before it is judged. What the oracle found,
 *  and whether each visit back was set aside. */
async function walk(
	world: World,
	tab: Tab,
	trips: number,
	back: (visit: number) => void = () => {}
): Promise<{ found: string[]; aside: boolean[] }> {
	const leaks = new Leaks();
	const found: string[] = [];
	const aside: boolean[] = [];
	const judge = (): void => {
		const b = leaks.check(tab, world);
		if (b) found.push(b.detail);
	};
	await world.go(tab, 'goto', '/router-history');
	await world.quiesce();
	judge();
	for (let visit = 2; visit <= trips + 1; visit++) {
		const link = doc(tab).querySelector<HTMLElement>('[data-to-fragments]');
		if (link === null) break;
		link.click();
		await world.quiesce();
		judge();
		await world.go(tab, 'back');
		await world.quiesce();
		back(visit);
		judge();
		aside.push(leaks.aside(tab));
	}
	return { found, aside };
}

/** The rules the page broke, by code. */
const rules_broken = (tab: Tab): string[] =>
	(
		(
			tab.page.mainFrame.window as unknown as {
				__ogygia_rules?: () => Array<{ code: string; detail: string }>;
			}
		).__ogygia_rules?.() ?? []
	).map((b) => `${b.code}: ${b.detail}`);

describe.skipIf(!built)('a visit made from an answer changed on the way', () => {
	it('is not called a leak, the visits from whole answers are judged, and the head never gains a runtime script', async () => {
		// (a third of the page answers have one byte changed: some visits are set aside, and the
		// others judged. A changed folder in the next page's runtime script address once had the
		// router add that script to the head, a copy a visit: rule_head_adopted holds it now)
		const found: string[] = [];
		const broken: string[] = [];
		let judged = 0;
		let set_aside = 0;
		for (let seed = 1; seed <= 30; seed++) {
			const world = await World.make({
				seed,
				builds: [{ id: 'v1', output: OUTPUT }],
				faults: new Set(['tamper']),
				rates: { tamper: 0.3 }
			});
			try {
				const tab = world.tab(world.visitor('v'));
				const walked = await walk(world, tab, 3);
				for (const d of walked.found) found.push(`seed ${seed}: ${d}`);
				judged += walked.aside.filter((a) => !a).length;
				set_aside += walked.aside.filter((a) => a).length;
				for (const b of rules_broken(tab))
					if (b.startsWith('rule_head_adopted')) broken.push(`seed ${seed}: ${b}`);
				// (none, where the byte changed in the first answer's own runtime script)
				const n = doc(tab).head.querySelectorAll('script[data-ogygia-runtime]').length;
				if (n > 1) broken.push(`seed ${seed}: ${n} runtime scripts`);
			} finally {
				await world.end();
			}
		}
		expect(found).toEqual([]);
		expect(broken).toEqual([]);
		expect(judged).toBeGreaterThan(0);
		expect(set_aside).toBeGreaterThan(0);
	}, 300_000);

	it('leaves a head node kept visit after visit called a leak, beside it', async () => {
		const world = await World.make({ seed: 1, builds: [{ id: 'v1', output: OUTPUT }] });
		try {
			const tab = world.tab(world.visitor('v'));
			const { found, aside } = await walk(world, tab, 4, (visit) => {
				// (a visit that leaves a node in the head, which every swap keeps: one more a visit)
				doc(tab).head.append(doc(tab).createElement('meta'));
				// (and visit 2's own answer came with a byte changed: that visit alone is set aside)
				if (visit === 2) {
					const own = world.network.exchanges.findLast(
						(e) => e.from === tab.realm && new URL(e.url).pathname === '/router-history'
					);
					if (own === undefined) throw new Error('no answer of /router-history');
					own.tampered = true;
				}
			});
			expect(aside).toEqual([true, false, false, false]);
			expect(found.some((d) => d.includes('head grew visit after visit'))).toBe(true);
		} finally {
			await world.end();
		}
	}, 300_000);

	it('is set aside when its answer was warmed on a hover before the click, and changed on the way', async () => {
		const world = await World.make({ seed: 1, builds: [{ id: 'v1', output: OUTPUT }] });
		try {
			const tab = world.tab(world.visitor('v'));
			const leaks = new Leaks();
			await world.go(tab, 'goto', '/router-history');
			await world.quiesce();
			leaks.check(tab, world);
			const link = doc(tab).querySelector<HTMLElement>('[data-to-fragments]')!;
			// (the palaestra warms no link by default: this one on a hover, as an app may ask)
			link.setAttribute('data-sveltekit-preload-data', 'hover');
			const view = tab.page.mainFrame.window as unknown as Window & typeof globalThis;
			link.dispatchEvent(new view.MouseEvent('mouseover', { bubbles: true, composed: true }));
			await world.quiesce();
			const fragments = (): Array<(typeof world.network.exchanges)[number]> =>
				world.network.exchanges.filter(
					(e) => e.from === tab.realm && new URL(e.url).pathname === '/router-history/fragments'
				);
			const warmed = fragments();
			expect(warmed).toHaveLength(1);
			warmed[0]!.tampered = true;
			// (a check while still on /router-history: the warm is not that visit's answer)
			leaks.check(tab, world);
			expect(leaks.aside(tab)).toBe(false);
			link.click();
			await world.quiesce();
			// (the click took the warmed answer: no fetch of its own)
			expect(fragments()).toHaveLength(1);
			expect(new URL(tab.page.mainFrame.url).pathname).toBe('/router-history/fragments');
			leaks.check(tab, world);
			expect(leaks.aside(tab)).toBe(true);
		} finally {
			await world.end();
		}
	}, 300_000);
});
