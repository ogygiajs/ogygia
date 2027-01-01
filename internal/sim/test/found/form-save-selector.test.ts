// FOUND BY THE SIMULATOR, shrunk to 2 actions (written by `pnpm sim --shrink`): form continuity's
// check for a form marked autocomplete="off" used a selector happy-dom cannot parse, an unquoted
// value with the `i` flag, and the save threw on leaving a page with a form (#2364).
// [page-errors] after tab 0: click link #701: error: DOMException: Failed to execute 'querySelectorAll' on 'Element': '[autocomplete=off i]' is not a valid selector.
//
//   1. tab 0: click link #751
//   2. tab 0: click link #701
//
// Re-picked as seed 38 (it was 1000038402) once a fork mixed its name into its parent's key (#2962).
//
// Replay: pnpm sim --app ../../apps/palaestra --plan <this plan as a file> --step 2
// (Needs the app built for the simulator; skipped otherwise.)
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { signature } from '../../src/ci.ts';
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

const SEED = 38;
const PLAN: Plan = {
	actions: [
		{ kind: 'click', tab: 0, nth: 751, names: ['link /forms'] },
		{ kind: 'click', tab: 0, nth: 701, names: ['link /ctx-nav'] }
	],
	idle: false
};

describe.skipIf(!ready)('found: a form left on a page as it navigates', () => {
	it('saves its fields without an error in a DOM that reads only quoted selector values (page-errors 7a09309b1d)', async () => {
		process.env.SIM_APP = APP;
		const { run } = await import('../../src/cli.ts');
		const res = await run(SEED, PLAN.actions.length, Infinity, undefined, PLAN);
		// (its steps name the link to /forms, then the link away from it)
		expect(res.missed, 'the case it is for: a page with a form left by a link').toEqual([]);
		expect(res.broken.filter((b) => signature(b) === '7a09309b1d')).toEqual([]);
	}, 300_000);
});
