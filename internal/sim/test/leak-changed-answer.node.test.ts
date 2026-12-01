// A page answer with a byte changed on the way (the `tamper` fault) is other markup: a visit made
// from it may hold more elements than the visit before, which is the network's doing, not a visit
// that kept something (palaestra seed 1000015686, #2236). Only that visit is set aside: the visits
// made from answers that came whole are judged as before. Needs the palaestra build.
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

/** Goes to /router-history, then to its fragments page and back `trips` times, judging each visit;
 *  `back(visit)` runs once each visit back is at rest, before it is judged. What the oracle found. */
async function walk(
	world: World,
	tab: Tab,
	trips: number,
	back: (visit: number) => void = () => {}
): Promise<string[]> {
	const leaks = new Leaks();
	const found: string[] = [];
	const judge = (): void => {
		const b = leaks.check(tab, false, world);
		if (b) found.push(b.detail);
	};
	const doc = (): Document => tab.page.mainFrame.document as unknown as Document;
	await world.go(tab, 'goto', '/router-history');
	await world.quiesce();
	judge();
	for (let visit = 2; visit <= trips + 1; visit++) {
		const link = doc().querySelector<HTMLElement>('[data-to-fragments]');
		if (link === null) break;
		link.click();
		await world.quiesce();
		judge();
		await world.go(tab, 'back');
		await world.quiesce();
		back(visit);
		judge();
	}
	return found;
}

describe.skipIf(!built)('a visit made from an answer changed on the way', () => {
	it('is not called a leak, and the head never holds more than the runtime script the document loaded', async () => {
		// (every page answer has one byte changed: in some seeds the changed bytes give a visit of
		// /router-history more elements than the last, seeds 3 and 4 on the palaestra; in seed 27 a
		// changed folder in the runtime script's address, which the router added to the head, a copy
		// a visit, until it kept only the document's own)
		const found: string[] = [];
		const runtimes: string[] = [];
		for (let seed = 1; seed <= 30; seed++) {
			const world = await World.make({
				seed,
				builds: [{ id: 'v1', output: OUTPUT }],
				faults: new Set(['tamper']),
				rates: { tamper: 1 }
			});
			try {
				const tab = world.tab(world.visitor('v'));
				for (const d of await walk(world, tab, 3)) found.push(`seed ${seed}: ${d}`);
				const head = (tab.page.mainFrame.document as unknown as Document).head;
				const n = head.querySelectorAll('script[data-ogygia-runtime]').length;
				// (none, where the byte changed in the first answer's own runtime script: seed 25)
				if (n > 1) runtimes.push(`seed ${seed}: ${n} runtime scripts`);
			} finally {
				await world.end();
			}
		}
		expect(found).toEqual([]);
		expect(runtimes).toEqual([]);
	}, 300_000);

	it('leaves a head node kept visit after visit called a leak, beside it', async () => {
		const world = await World.make({ seed: 1, builds: [{ id: 'v1', output: OUTPUT }] });
		try {
			const tab = world.tab(world.visitor('v'));
			const found = await walk(world, tab, 4, (visit) => {
				const doc = tab.page.mainFrame.document as unknown as Document;
				// (a visit that leaves a node in the head, which every swap keeps: one more a visit)
				doc.head.append(doc.createElement('meta'));
				// (and visit 2's own answer came with a byte changed: that visit alone is set aside)
				if (visit === 2) {
					const own = world.network.exchanges.findLast(
						(e) => e.from === tab.realm && new URL(e.url).pathname === '/router-history'
					);
					if (own === undefined) throw new Error('no answer of /router-history');
					own.tampered = true;
				}
			});
			expect(found.some((d) => d.includes('head grew visit after visit'))).toBe(true);
		} finally {
			await world.end();
		}
	}, 300_000);
});
