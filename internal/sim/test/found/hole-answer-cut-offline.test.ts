// FOUND BY THE ALWAYS-ON SIMULATOR (seed 1000181558, 40 actions, faults: reorder, drop, redirect,
// stall; #3288). On /defer-twins a hole's first two answers came later than asked (buggify
// `hole.answer-later`), and its third try's body stalled until a 30 s outage broke it off. A
// browser fails the read of a body the network broke with a `TypeError` (the Fetch standard;
// Chromium "network error", Firefox "Error in body stream", WebKit "Load failed"), which the runtime
// reads as no response: offline, it waits for `online` and asks again. The simulator's DOM wrapped
// it in a `DOMException` (`EncodingError`), no browser's word: the runtime read it as the server's
// answer, spent its last try, and the hole kept its fallback after the outage, without its sheet:
// [outage-recovery] https://app.test/defer-twins … + <style data-ogygia-region-css="/_app/immutable/assets/og-hole.….css">
// (Needs the app built for the simulator; skipped otherwise.)
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const APP = fileURLToPath(new URL('../../../../apps/palaestra', import.meta.url));
const ready = ['/.svelte-kit/sim-builds/v1', '/.svelte-kit/output'].some((b) =>
	existsSync(`${APP}${b}/server/index.js`)
);

const SEED = 1000181558;

describe.skipIf(!ready)('found: a hole answer an outage broke off (#3288)', () => {
	it('a hole whose answer’s body an outage broke off asks again once the tab is back online, and the page recovers', async () => {
		process.env.SIM_APP = APP;
		const { run } = await import('../../src/cli.ts');
		let lost = 0;
		const res = await run(SEED, 40, Infinity, async (world) => {
			lost = world.network.exchanges.filter(
				(e) => new URL(e.url).pathname === '/__ogygia__' && e.lost === true
			).length;
		});
		expect(lost, 'the case it is for: an outage broke a hole answer’s body off').toBeGreaterThan(0);
		expect(res.broken.filter((b) => b.oracle === 'outage-recovery').map((b) => b.detail)).toEqual(
			[]
		);
	}, 300_000);
});
