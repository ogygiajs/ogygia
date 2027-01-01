// FOUND BY THE SIMULATOR (palaestra, seed 320519035, shrunk to 3 actions; #2007): on /data the
// visitor presses "bump +1" in the remote counter island, whose command stalls on the network, and
// goes back before it answers. The handler's `count.refresh()` then ran on a query its island had
// left. Once a fork mixed its name into its parent's key (#2962) no seed of its plan stalled the
// command (300 tried), so the scene is set by hand: the command is held until the page is back on
// `/`. On the code before #2007 the release throws "No cached query found". (Skipped without
// `vite build` in apps/palaestra.)
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { page_errors } from '../../src/oracles.ts';
import { World } from '../../src/world.ts';
import { user_click } from '../../src/workload.ts';

const OUTPUT = fileURLToPath(
	new URL('../../../../apps/palaestra/.svelte-kit/output', import.meta.url)
);
const built = existsSync(`${OUTPUT}/server/index.js`);

describe.skipIf(!built)('found: a query refreshed after its island left', () => {
	it('a click handler that refreshes a query after its island left the page throws nothing', async () => {
		const world = await World.make({ seed: 1, builds: [{ id: 'v1', output: OUTPUT }] });
		try {
			const tab = world.tab(world.visitor('v'));
			await world.go(tab, 'goto', '/');
			await world.quiesce();
			const doc = (): Document => tab.page.mainFrame.document as unknown as Document;
			user_click(doc().querySelector('a[href="/data"]')!);
			await world.quiesce();
			expect(tab.page.mainFrame.url).toBe('https://app.test/data');
			const bump = [...doc().querySelectorAll('button')].find((b) =>
				b.textContent?.includes('bump +1')
			);
			expect(bump).toBeDefined();

			const held: string[] = [];
			const release = world.network.hold((u) => {
				const command = u.pathname.startsWith('/_app/remote/');
				if (command) held.push(u.pathname);
				return command;
			});
			user_click(bump!);
			await world.loop.run(200);
			await world.go(tab, 'back');
			expect(held.length).toBeGreaterThan(0);
			expect(tab.page.mainFrame.url).toBe('https://app.test/');
			expect(tab.documents).toBe(1);

			release();
			await world.quiesce();
			await world.loop.run(5000);
			await world.quiesce();
			expect(
				world.network.exchanges.filter(
					(e) => new URL(e.url).pathname.startsWith('/_app/remote/') && e.status === 200
				).length
			).toBeGreaterThan(0);
			expect(page_errors(tab, world)?.detail).toBeUndefined();
		} finally {
			await world.end();
		}
	}, 120_000);
});
