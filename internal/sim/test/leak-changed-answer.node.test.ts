// A page answer with a byte changed on the way (the `tamper` fault) is other markup: a visit made
// from it may have more elements than the visit before, and that is the network's doing, not a
// visit that kept something (palaestra seed 1000015686, #2236: /router-history 18 → 19 → 23, the
// third visit's HTML changed on the way). Needs the palaestra build.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Leaks } from '../src/oracles.ts';
import { World } from '../src/world.ts';

const OUTPUT = fileURLToPath(
	new URL('../../../apps/palaestra/.svelte-kit/output', import.meta.url)
);
const built = existsSync(`${OUTPUT}/server/index.js`);

describe.skipIf(!built)('a visit made from an answer changed on the way', () => {
	it('is not called a leak when it has more elements than the visit before', async () => {
		const found: string[] = [];
		let changed = 0;
		// (every page answer has one byte changed: in some seeds the changed bytes give each visit of
		// /router-history a few more elements than the last; seeds 3, 4 and 27 on the palaestra)
		for (let seed = 1; seed <= 30; seed++) {
			const world = await World.make({
				seed,
				builds: [{ id: 'v1', output: OUTPUT }],
				faults: new Set(['tamper']),
				rates: { tamper: 1 }
			});
			try {
				const tab = world.tab(world.visitor('v'));
				const leaks = new Leaks();
				const doc = (): Document => tab.page.mainFrame.document as unknown as Document;
				await world.go(tab, 'goto', '/router-history');
				await world.quiesce();
				const report = (b: ReturnType<Leaks['check']>): void => {
					if (b) found.push(`seed ${seed}: ${b.detail}`);
				};
				report(leaks.check(tab, false, world));
				for (let visit = 2; visit <= 4; visit++) {
					const link = doc().querySelector<HTMLElement>('[data-to-fragments]');
					if (link === null) break;
					link.click();
					await world.quiesce();
					report(leaks.check(tab, false, world));
					await world.go(tab, 'back');
					await world.quiesce();
					report(leaks.check(tab, false, world));
				}
				if (world.network.exchanges.some((e) => e.tampered)) changed++;
			} finally {
				await world.end();
			}
		}
		expect(changed).toBeGreaterThan(0);
		expect(found).toEqual([]);
	}, 300_000);
});
