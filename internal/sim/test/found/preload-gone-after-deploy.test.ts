// FOUND BY THE SIMULATOR (palaestra with `pnpm sim:builds`, seed 940000092), shrunk to 9 actions:
// after a deploy whose old files are gone, a tab on a page of the old build preloads a region file
// again that it had asked for before (now a 404). The simulator's module loader had already failed
// that file, and handed happy-dom its own words ("<url>: status 404"), which happy-dom's failed
// modulepreload said as the page's error; a failed download is said as the DOM library says one
// ("Failed to perform request"), which a deploy explains. Re-picked as seed 292 once a fork mixed
// its name into its parent's key (#2962), and a fixed script once that run's missing files were
// chunks, not a region's. With the loader's old words (src/modules.ts `fetch_code`) the page error is
// the region file's `status 404`. (Skipped without the app's two sim builds: with one, no deploy.)
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BUILD_IDS, builds_of } from '../../src/builds.ts';
import { page_errors } from '../../src/oracles.ts';
import { user_click } from '../../src/workload.ts';
import { World } from '../../src/world.ts';

const APP = fileURLToPath(new URL('../../../../apps/palaestra', import.meta.url));
const BUILDS = builds_of(APP);

describe.skipIf(BUILDS.length !== BUILD_IDS.length)(
	'found: a region file a deploy took, preloaded again',
	() => {
		it('fails as a download the deploy explains', async () => {
			const world = await World.make({
				seed: 1,
				builds: BUILDS,
				rollover: { window: 0, old_files: false, purge: true }
			});
			try {
				const tab = world.tab(world.visitor('alice'));
				await world.go(tab, 'goto', '/nested-css');
				await world.quiesce();
				const doc = tab.page.mainFrame.document as unknown as Document;
				const asleep = doc.querySelector('ogygia-region[wake="interaction"] button');
				expect(
					asleep,
					'the case it is for: a region whose file is not asked for yet'
				).not.toBeNull();
				expect(await world.deploy_next()).toBe(true);
				// the visitor wakes it: its file is gone
				user_click(asleep!);
				await world.loop.run(10_000);
				const gone = world.network.exchanges
					.filter((e) => e.status === 404)
					.map((e) => new URL(e.url))
					.find((u) => u.pathname.startsWith('/_app/immutable/og-region.'));
				expect(gone, 'the case it is for: a region file the deploy took').toBeDefined();
				const link = doc.createElement('link');
				link.rel = 'modulepreload';
				link.href = gone!.href;
				doc.head.append(link);
				await world.quiesce();
				expect(tab.documents, 'the case it is for: the old build’s page still').toBe(1);
				expect(page_errors(tab, world)).toBeNull();
				expect(
					[...tab.errors, ...tab.console].filter((l) =>
						l.includes(`${gone!.pathname}". Status 404`)
					),
					'the case it is for: the preload failed'
				).toHaveLength(1);
			} finally {
				await world.end();
			}
		}, 120_000);
	}
);
