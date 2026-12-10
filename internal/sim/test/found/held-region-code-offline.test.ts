// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000064890, #2646; the seed's run moved since, so this is
// its ordering as a fixed script): on /held-hole, an island's remote query gives a held region that
// wakes (`Card`, with a server island in it). The connection drops as the page asks for the held
// region's code, and comes back 5 s later. Its file and the one retry fail offline, and nothing
// else failed (no dependency the module map keeps failed). An island's wake waits for `online` and
// loads again (#891); the held region's hydrate gave up for good: it shows its server HTML, its
// button does nothing, until a reload. (Skipped without the app built for the simulator.)
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { islands_wake, outage_only } from '../../src/oracles.ts';
import { World } from '../../src/world.ts';

const OUTPUT = fileURLToPath(
	new URL('../../../../apps/palaestra/.svelte-kit/output', import.meta.url)
);
const built = existsSync(`${OUTPUT}/server/index.js`);

describe.skipIf(!built)('found: a held region whose code an outage failed', () => {
	it('wakes once the tab is back online, as an island does', async () => {
		const world = await World.make({
			seed: 1,
			builds: [{ id: 'v1', output: OUTPUT }],
			secret: 'sim-secret'
		});
		try {
			const tab = world.tab(world.visitor('alice'));
			// the connection drops as the held region's code is asked for (the second island file the
			// page asks: the host's comes first), for 5 s
			const send = world.network.send.bind(world.network);
			let files = 0;
			let dropped: string | null = null;
			world.network.send = (realm, request, handler, ended) => {
				const path = new URL(request.url).pathname;
				if (dropped === null && path.startsWith('/_app/immutable/og-region.') && files++ === 1) {
					dropped = path;
					world.network.offline(tab.name, true);
				}
				return send(realm, request, handler, ended);
			};
			await world.go(tab, 'goto', '/held-hole');
			await world.loop.run(5_000);
			world.network.offline(tab.name, false);
			// a minute online, then at rest
			await world.loop.run(60_000);
			expect(await world.quiesce()).toBe(true);
			expect(dropped).not.toBeNull();
			expect(outage_only(world, tab)).toBe(true);
			const doc = tab.page.mainFrame.document as unknown as Document;
			const held = doc.querySelector('ogygia-region[live]');
			expect(held?.querySelector('[data-held-card]')).not.toBe(null);
			expect(held!.hasAttribute('data-hydrated')).toBe(true);
			expect(islands_wake(tab, world)).toBe(null);
		} finally {
			await world.end();
		}
	}, 120_000);
});
