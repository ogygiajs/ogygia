// FOUND BY THE ALWAYS-ON SIMULATOR (seeds 1000164492, 7 actions, and 1000201433, 29 actions; faults
// with tamper; #3215). On /remote-batch a changed byte in a remote query batch's answer renamed its
// top-level key (`{"type":"result","data":…}` came as `"dat�"`): still valid JSON, so Kit's
// remote client read the missing field and threw an uncaught
// `TypeError: Cannot read properties of undefined (reading '0')`. That is the network's change,
// not the app's: the page-errors oracle excuses a TypeError in a document a remote function's
// answer came to changed.
// Seed 1000201433 (29 actions) showed the same on the one build the scheduled run makes; with the
// two the check job makes (`pnpm sim:builds`), its deploys change the run and no remote answer
// comes changed, so only seed 1000164492, which shows it on both, is kept.
// (Needs the app built for the simulator; skipped otherwise.)
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import type { World } from '../../src/world.ts';

const APP = fileURLToPath(new URL('../../../../apps/palaestra', import.meta.url));
const ready = ['/.svelte-kit/sim-builds/v1', '/.svelte-kit/output'].some((b) =>
	existsSync(`${APP}${b}/server/index.js`)
);

describe.skipIf(!ready)('found: a remote answer whose key a changed byte renamed (#3215)', () => {
	it.each([[1000164492, 7]])(
		'seed %i: Kit’s remote client throwing on a changed answer is the network’s, not a page error',
		async (seed, steps) => {
			process.env.SIM_APP = APP;
			const { run } = await import('../../src/cli.ts');
			const { World } = await import('../../src/world.ts');
			// (the world as the run ends: the rest check runs only when no finding broke the run)
			const ends = vi.spyOn(World.prototype, 'end');
			try {
				const res = await run(seed, steps);
				// (every world the run ended: a run may end a reference world after the visitor's)
				const changed = (ends.mock.contexts as World[]).flatMap((w) =>
					w.network.exchanges.filter(
						(e) => e.tampered && new URL(e.url).pathname.startsWith('/_app/remote/')
					)
				).length;
				expect(
					changed,
					'the case it is for: a remote function’s answer came changed'
				).toBeGreaterThan(0);
				expect(res.broken.filter((b) => b.oracle === 'page-errors').map((b) => b.detail)).toEqual(
					[]
				);
			} finally {
				ends.mockRestore();
			}
		},
		300_000
	);
});
