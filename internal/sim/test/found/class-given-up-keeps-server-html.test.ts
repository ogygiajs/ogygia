// FOUND BY THE SIMULATOR, shrunk to 1 action (written by `pnpm sim --shrink`): a region whose
// render reads a class whose module can never load in this document (a chunk it imports failed on
// the first load) went through Svelte's recovery, which threw the server HTML away (#2403).
// [ssr-hydrate] after tab 0: click link #485: https://app.test/ctx-nav: warn: Failed to hydrate:  OgygiaError: [ogygia] https://ogygiajs.dev/e/transportable_class_missing?tag=src%2Flib%2Fcounter-object.svelte.ts%23SharedCounter&failure=load
//
//   1. tab 0: click link #485
//
// Re-picked as seed 98 (it was 1000047266) once a fork mixed its name into its parent's key (#2962):
// its run cuts the chunk that holds the class, the case the fix is for. On the code before #2437 it
// fails as the old seed did.
//
// Replay: pnpm sim --app ../../apps/palaestra --plan <this plan as a file> --step 1
// (Needs the app built for the simulator; skipped otherwise.)
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { signature } from '../../src/ci.ts';
import type { Plan } from '../../src/cli.ts';

const APP = fileURLToPath(new URL('../../../../apps/palaestra', import.meta.url));
const GEN: number | null = null;
const BUILT = ['/.svelte-kit/sim-builds/v1', '/.svelte-kit/output'];
const ready = ((): boolean => {
	if (!BUILT.some((b) => existsSync(`${APP}${b}/server/index.js`))) return false;
	if (GEN === null) return true;
	const plan = `${APP}/src/lib/gen/plan.json`;
	return existsSync(plan) && JSON.parse(readFileSync(plan, 'utf8')).seed === GEN;
})();

const SEED = 98;
const PLAN: Plan = {
	actions: [{ kind: 'click', tab: 0, nth: 485, names: ['link /ctx-nav'] }],
	idle: true
};

describe.skipIf(!ready)('found: a region that reads a given-up class', () => {
	it('fails its hydrate and keeps the server HTML: no Failed to hydrate (ssr-hydrate b770198b9a)', async () => {
		process.env.SIM_APP = APP;
		const { run } = await import('../../src/cli.ts');
		let cut: string[] = [];
		const res = await run(
			SEED,
			PLAN.actions.length,
			Infinity,
			async (world) => {
				cut = world.network.exchanges
					.filter((e) => e.cut && new URL(e.url).pathname.startsWith('/_app/immutable/'))
					.map((e) => new URL(e.url).pathname)
					.filter((path) => {
						const file = BUILT.map((b) => `${APP}${b}/client${path}`).find((f) => existsSync(f));
						return file !== undefined && readFileSync(file, 'utf8').includes('SharedCounter');
					});
			},
			PLAN
		);
		expect(res.missed).toEqual([]);
		expect(res.broken.filter((b) => signature(b) === 'b770198b9a')).toEqual([]);
		expect(cut.length).toBeGreaterThan(0);
	}, 300_000);
});
