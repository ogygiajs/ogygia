// FOUND BY THE SIMULATOR (palaestra, seed 1000056352, 40 actions; #2535): /ooo loads, and its head
// sends one batch for its three slow holes. Before it answers, the visitor clicks a link to /ooo
// again. The navigation leaves the holes to that batch, since they are in flight, then ends the page
// it left and the batch with it; so each hole asks again on its own (waste: asked twice).
// Pinned as that ordering once a fork mixed its name into its parent's key (#2962); its seed no
// longer reached it on main before that (1000056352 never went to /ooo).
// (Skipped without the app built.)
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { signature } from '../../src/ci.ts';
import type { Plan } from '../../src/cli.ts';

const APP = fileURLToPath(new URL('../../../../apps/palaestra', import.meta.url));
const ready = ['/.svelte-kit/sim-builds/v1', '/.svelte-kit/output'].some((b) =>
	existsSync(`${APP}${b}/server/index.js`)
);

const PLAN: Plan = {
	actions: [
		{ kind: 'goto', tab: 0, path: '/ooo' },
		{ kind: 'click', tab: 0, nth: 0, names: ['link /ooo'] }
	]
};

describe.skipIf(!ready)('found: a click to the same page while its batch is in flight', () => {
	it('asks each hole once (e74f8a3661)', async () => {
		process.env.SIM_APP = APP;
		const { run } = await import('../../src/cli.ts');
		const res = await run(6, PLAN.actions.length, Infinity, undefined, PLAN);
		expect(res.missed, 'the case it is for: the click to /ooo').toEqual([]);
		expect(
			res.coverage.steps['batch stream: streaming -> cancelled'],
			'the case it is for: the batch ended with the page it left'
		).toBeGreaterThan(0);
		expect(res.broken.filter((b) => b.oracle !== 'known' && signature(b) === 'e74f8a3661')).toEqual(
			[]
		);
	}, 300_000);
});
