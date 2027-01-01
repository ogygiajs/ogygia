// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000159126, 40 actions, faults: reorder, duplicate;
// #3163). Going back to /nav-batch, the page's batch broke and stalled (buggify), and its holes
// asked one by one: the islands endpoint's rate limit answered each with a 429 and a
// `Retry-After` of up to a minute, the visitor's window. The holes wait that out, as the server
// asked (policies.ts `region_rate_limited`), and ask again. The action's rest came 2 s later, and
// the per-action check read the waiting holes as stuck:
// [stuck] after tab 0: back: at rest: https://app.test/nav-batch: at rest, still hole#1 retrying,
// hole#2 retrying, hole#3 retrying, hole#4 retrying, page-retry#1 waiting
// A document the server told to wait owes that wait, as one a fault touched does: the run's end
// waits its timers out, then judges it.
// (Needs the app built for the simulator; skipped otherwise.)
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const APP = fileURLToPath(new URL('../../../../apps/palaestra', import.meta.url));
const ready = ['/.svelte-kit/sim-builds/v1', '/.svelte-kit/output'].some((b) =>
	existsSync(`${APP}${b}/server/index.js`)
);

const SEED = 1000159126;
/** The run's action that went back to /nav-batch, where the holes were rate limited. */
const BACK = 18;

describe.skipIf(!ready)('found: holes a rate limit told to wait (#3163)', () => {
	it('holes waiting out a 429’s Retry-After are not stuck, and the run’s end finds them answered', async () => {
		process.env.SIM_APP = APP;
		const { run } = await import('../../src/cli.ts');
		const res = await run(SEED, BACK);
		// (from the trace: an action's finding ends the run before the run end's checks)
		const limited = res.log.filter((l) => / net response \d+ 429$/.test(l)).length;
		expect(
			limited,
			'the case it is for: the islands endpoint rate limited the holes'
		).toBeGreaterThan(0);
		expect(res.broken.filter((b) => b.oracle === 'stuck').map((b) => b.detail)).toEqual([]);
	}, 300_000);
});
