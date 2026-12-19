// FOUND BY THE SIMULATOR, shrunk to 4 actions (written by `pnpm sim --shrink`); found as seed
// 260639017, re-picked as seed 1 once a request's fate stopped reading its file's hash (#2110): on
// the code before #1618 the plan fails with it, as it did with the old seed:
// [ssr-hydrate] after tab 1: back: https://app.test/soft-race: warn: https://svelte.dev/e/hydration_mismatch
//
//   1. new tab at /soft-race, behind
//   2. tab 1: press button #37, then again 20 ms later
//   3. tab 1: click link #333
//   4. tab 1: back
//
// Replay: pnpm sim --app ../../apps/palaestra --plan <this plan as a file> --step 4
// (Needs the app built for the simulator; skipped otherwise.)
// Re-picked as seed 82 (it was 1) once a fork mixed its name into its parent's key (#2962): its
// refresh fetches /soft-race while the page is there, and on the code before #1618 the back takes
// that kept answer and fails as above.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Plan } from '../../src/cli.ts';

const APP = fileURLToPath(new URL('../../../../apps/palaestra', import.meta.url));
const GEN: number | null = null;
const ready = ((): boolean => {
	const built = ['/.svelte-kit/sim-builds/v1', '/.svelte-kit/output'];
	if (!built.some((b) => existsSync(`${APP}${b}/server/index.js`))) return false;
	if (GEN === null) return true;
	const plan = `${APP}/src/lib/gen/plan.json`;
	return existsSync(plan) && JSON.parse(readFileSync(plan, 'utf8')).seed === GEN;
})();

const SEED = 82;
const PLAN: Plan = {
	actions: [
		{ kind: 'background', path: '/soft-race' },
		{
			kind: 'twice',
			tab: 1,
			nth: 37,
			after: 20,
			names: ['button og-region "refresh (0)"', 'button og-region "refresh (1)"']
		},
		{ kind: 'click', tab: 1, nth: 333, names: ['link /plain'] },
		{ kind: 'back', tab: 1 }
	],
	idle: false
};

describe.skipIf(!ready)('found: ssr-hydrate-9eeb6d', () => {
	it('a page refreshed, left and gone back to hydrates its regions: no ssr-hydrate', async () => {
		process.env.SIM_APP = APP;
		const { run } = await import('../../src/cli.ts');
		let pages: number[] = [];
		const res = await run(
			SEED,
			PLAN.actions.length,
			Infinity,
			async (world) => {
				pages = world.network.exchanges
					.filter((e) => e.url === 'https://app.test/soft-race')
					.map((e) => e.at);
			},
			PLAN
		);
		const begun = (n: number): number =>
			Number(res.log.find((l) => l.includes(` # action ${n}:`))?.split(' ')[0]);
		const refreshes = pages.filter((at) => at > begun(2) && at < begun(3));
		expect(res.missed).toEqual([]);
		expect(res.broken.filter((b) => b.oracle === 'ssr-hydrate').map((b) => b.detail)).toEqual([]);
		expect(refreshes.length).toBeGreaterThan(0);
	}, 300_000);
});
