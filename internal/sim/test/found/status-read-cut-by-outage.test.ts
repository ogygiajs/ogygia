// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000179597, 40 actions, faults: reorder, redirect, stall;
// #3275), shrunk to 3 actions. An island's press asks core's lazy hydrate code, whose dependency
// stalls and is cut by a 1 s outage: the browser keeps that dependency failed for the document's
// life, so only a reload can wake the island. Each retry of the hydrate code comes whole (timed as
// WebKit does: a response start, no status), so the loader reads its status with a `HEAD`, from a
// lazy chunk of its own (runtime/status-told.ts). A second outage cut that chunk's download too,
// and it was a plain `import()`: the browser kept it failed, every later status read told nothing,
// and the loader asked again and again and never said the page needs a reload. The island ended
// `island_load_failed`, asleep in a document only outages had touched:
// [islands-wake] at rest: https://app.test/remote-seed-gate/island-in-lake-silent: <ogygia-region
// … wake="visible" … data-og-woke="interaction"> showing "silent island in the lake: count is 0"
//
// Replay: pnpm sim --plan <this plan as a file> --step 3
// (Needs the app built for the simulator; skipped otherwise.)
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Plan } from '../../src/cli.ts';

const APP = fileURLToPath(new URL('../../../../apps/palaestra', import.meta.url));
const ready = ['/.svelte-kit/sim-builds/v1', '/.svelte-kit/output'].some((b) =>
	existsSync(`${APP}${b}/server/index.js`)
);

const SEED = 1000179597;
const PLAN: Plan = {
	actions: [
		{
			kind: 'eager',
			tab: 0,
			path: '/remote-seed-gate/island-in-lake-silent',
			nth: 220,
			after: 150,
			names: ['button og-region "count is 0"']
		},
		{
			kind: 'outage',
			tab: 0,
			during: 'press',
			nth: 837,
			after: 100,
			lasts: 1000,
			names: ['button og-region "count is 0"']
		},
		{
			kind: 'outage',
			tab: 0,
			during: 'press',
			nth: 979,
			after: 5,
			lasts: 1000,
			names: ['button og-region "count is 0"']
		}
	],
	idle: false
};

/** The status read's own chunk in the build the run serves (it names its export), by path. */
function status_read_chunk(): string | null {
	for (const b of ['/.svelte-kit/sim-builds/v1', '/.svelte-kit/output']) {
		const dir = `${APP}${b}/client/_app/immutable/chunks`;
		if (!existsSync(dir)) continue;
		const file = readdirSync(dir).find(
			(f) => f.endsWith('.js') && readFileSync(`${dir}/${f}`, 'utf8').includes('as status_told}')
		);
		return file ? `/_app/immutable/chunks/${file}` : null;
	}
	return null;
}

describe.skipIf(!ready)('found: a status read an outage cut (#3275)', () => {
	it('a lazy chunk whose dependency an outage cut says once that the page needs a reload, even when the status read’s own download was cut too', async () => {
		process.env.SIM_APP = APP;
		const { run } = await import('../../src/cli.ts');
		const chunk = status_read_chunk();
		let status_read_lost = false;
		const res = await run(
			SEED,
			PLAN.actions.length,
			Infinity,
			async (world, v) => {
				const tab = v.tabs[0]!;
				status_read_lost = world.network.exchanges.some(
					(e) => e.from === tab.realm && new URL(e.url).pathname === chunk && e.lost === true
				);
			},
			PLAN
		);
		expect(chunk, 'the build has the status read as a chunk of its own').not.toBeNull();
		expect(status_read_lost, 'the case it is for: the status read’s download broke offline').toBe(
			true
		);
		expect(res.missed).toEqual([]);
		expect(res.broken.filter((b) => b.oracle === 'islands-wake').map((b) => b.detail)).toEqual([]);
		// (each action's words are taken off the tab's console as it ends: the log keeps them)
		const reloads = res.log.filter(
			(l) => l.includes(' said ') && l.includes('/e/chunk_reload_needed')
		);
		expect(reloads).toHaveLength(1);
	}, 300_000);
});
