// FOUND BY THE SIMULATOR (#3375, #3376, #3377): after #3337 left `ogygia:boot/kit-env` a pure
// re-export of the runtime's reader, Rolldown followed it straight to `runtime/kit-env.js` and put
// the virtual reader id only in the lazy env-need chunk. The build's env dep map matched the
// virtual id, so no island said it read Kit's public env, no page stamped `needs="env"`, and the
// runtime never loaded `/_app/env.js`: every region on /env-dynamic-public (and its -load and
// -later pages) warned `kit_env_missing?why=absent`. (Skipped without the app built for the
// simulator.)
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const APP = fileURLToPath(new URL('../../../../apps/palaestra', import.meta.url));
const built = ['/.svelte-kit/sim-builds/v1', '/.svelte-kit/output'].some((b) =>
	existsSync(`${APP}${b}/server/index.js`)
);

const SEED = 1000203320;
const STEPS = 40;

describe.skipIf(!built)(
	'found: a region whose env module is a pure re-export keeps needs="env"',
	() => {
		it('seed 1000203320: /env-dynamic-public says no kit_env_missing waste', async () => {
			process.env.SIM_APP = APP;
			const { run } = await import('../../src/cli.ts');
			const res = await run(SEED, STEPS);
			const visited = res.actions.some(
				(a) => a.kind === 'goto' && a.path === '/env-dynamic-public'
			);
			expect(visited, 'the case it is for: the go to /env-dynamic-public').toBe(true);
			const missing = res.broken.filter(
				(b) => b.oracle === 'waste' && b.detail.includes('kit_env_missing')
			);
			expect(missing, 'the case it is for: zero kit_env_missing waste').toEqual([]);
		}, 300_000);
	}
);
