// Two builds of the same code are the same world: Kit's version was the build's moment, so every
// rebuild renamed the chunks it reaches, each request drew another fate, and a seed ran another run.
// A mutant's build is a rebuild: gen 208 seed 13 "killed" 18 federation mutants alike, one a log
// label's (run 3). Each sim build's version is its id.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BUILD_IDS, builds_of } from '../src/builds.ts';

const config = async (app: string, build?: string) => {
	const before = process.env.VITE_SIM_BUILD;
	if (build === undefined) delete process.env.VITE_SIM_BUILD;
	else process.env.VITE_SIM_BUILD = build;
	try {
		const url = new URL(`../../../apps/${app}/svelte.config.js`, import.meta.url);
		url.search = `?at=${build ?? 'none'}`;
		return ((await import(url.href)).default as { kit?: { version?: { name?: string } } }).kit
			?.version?.name;
	} finally {
		if (before === undefined) delete process.env.VITE_SIM_BUILD;
		else process.env.VITE_SIM_BUILD = before;
	}
};

describe("a sim build's Kit version", () => {
	it('is its build id, for the generated app and the palaestra', async () => {
		for (const app of ['sim-gen', 'palaestra']) {
			expect(await config(app, 'v1')).toBe('v1');
			expect(await config(app, 'v2')).toBe('v2');
		}
	});

	it('is left to Kit outside the simulator', async () => {
		for (const app of ['sim-gen', 'palaestra']) expect(await config(app)).toBeUndefined();
	});

	it("is the peer's own name for the generated peer (one build, never deployed)", async () => {
		expect(await config('sim-gen-peer')).toBe('peer');
	});
});

const PALAESTRA = fileURLToPath(new URL('../../../apps/palaestra', import.meta.url));

describe.skipIf(builds_of(PALAESTRA).length === 0)(
	"the app's own build, after `pnpm sim:builds`",
	() => {
		it('is the first sim build, as after one `VITE_SIM_BUILD=v1` build', () => {
			const version = (output: string) =>
				(
					JSON.parse(readFileSync(join(output, 'client', '_app', 'version.json'), 'utf8')) as {
						version: string;
					}
				).version;
			expect(
				version(join(PALAESTRA, '.svelte-kit', 'output')),
				'the app was built again after `pnpm sim:builds` (a plain `vite build` names its version by the moment): run `pnpm sim:builds` again'
			).toBe(BUILD_IDS[0]);
		});
	}
);

// (the deploy tests, deploy.node.test.ts and the check above skip with no sim builds: were the check
// job's build step to make none, they would all pass testing nothing, #2998)
describe.runIf(process.env.CI)('in CI', () => {
	it('both sim builds of the palaestra are there, so the deploy tests run', () => {
		expect(
			builds_of(PALAESTRA).map((b) => b.id),
			'the check job’s “Build the palaestra twice (rules on)” step (`pnpm sim:builds`) should have made them'
		).toEqual([...BUILD_IDS]);
	});
});
