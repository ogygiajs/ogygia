// FOUND BY THE SIMULATOR (palaestra, seed 1000056352, 40 actions; #2535): /ooo loads, and its head
// sends one batch for its three slow holes. Before it answers, the visitor clicks a link to /ooo
// again. The navigation leaves the holes to that batch, since they are in flight, then ends the page
// it left and the batch with it; so each hole asks again on its own (waste: asked twice).
// Pinned once a fork mixed its name into its parent's key (#2962); its seed no longer reached it on
// main before that (1000056352 never went to /ooo). Seed 177 clicks the link to /ooo on /, then the
// one on /ooo 300 ms later, while the first page's batch is on its way. With a batch held only by
// the page that sent it (src/runtime/frame-nav.ts `send_batches` not handing it to the next page),
// it says waste e74f8a3661. (Skipped without the app built.)
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { signature } from '../../src/ci.ts';
import type { Plan } from '../../src/cli.ts';

const APP = fileURLToPath(new URL('../../../../apps/palaestra', import.meta.url));
const ready = ['/.svelte-kit/sim-builds/v1', '/.svelte-kit/output'].some((b) =>
	existsSync(`${APP}${b}/server/index.js`)
);

const AFTER = 300;
const PLAN: Plan = {
	actions: [
		{ kind: 'goto', tab: 0, path: '/' },
		{ kind: 'hurry', tab: 0, nth: 0, next: 0, after: AFTER, names: ['link /ooo', 'link /ooo'] }
	]
};

describe.skipIf(!ready)('found: a click to the same page while its batch is in flight', () => {
	it('asks each hole once (e74f8a3661)', async () => {
		process.env.SIM_APP = APP;
		const { run } = await import('../../src/cli.ts');
		const answers: Array<{ at: number; ended: number }> = [];
		const res = await run(
			177,
			PLAN.actions.length,
			Infinity,
			async (world) => {
				for (const e of world.network.exchanges)
					if (e.from.startsWith('tab-1#') && new URL(e.url).pathname === '/__ogygia__')
						answers.push({ at: e.at, ended: e.ended_at ?? Infinity });
			},
			PLAN
		);
		const clicked = res.log.map((l) => /^(\d+) # action 2:/.exec(l)).find((m) => m !== null);
		expect(clicked, "the run's log says when action 2 ran").toBeDefined();
		const second = Number(clicked![1]) + AFTER;
		expect(res.missed, 'the case it is for: both clicks found their link').toEqual([]);
		expect(
			answers.some((a) => a.at < second && a.ended > second),
			'the case it is for: the second click came while a batch was on its way'
		).toBe(true);
		expect(res.broken.filter((b) => b.oracle !== 'known' && signature(b) === 'e74f8a3661')).toEqual(
			[]
		);
	}, 300_000);
});
