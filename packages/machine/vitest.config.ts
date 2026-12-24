import { defineConfig } from 'vitest/config';
import { browser_runs, pluginTests, TEST_TIMEOUTS } from '@ogygia/config/vitest';

// Every test runs in node (the server and the compiler use machines) and in real browsers (the
// runtime does): Chromium, Firefox and WebKit, or the released Firefox (`OGYGIA_BROWSERS`), so no host's
// timers, AbortSignal or promise order is taken on faith.
const base = pluginTests();
/** The machine rigs' walks from where each planted bug forks, and the code told apart from each
 *  planted bug: run only in the `formal-rig` job (e2e.yml), with `OGYGIA_FORMAL_RIG=1`. */
const FORMAL_RIG_FILES: readonly string[] =
	process.env.OGYGIA_FORMAL_RIG === '1'
		? []
		: ['test/formal-*-forks.node.test.ts', 'test/formal-*-apart.node.test.ts'];
const browsers = await browser_runs();
/** The anumana models: run only in the `anumana` jobs (e2e.yml, anumana-bugs.yml), with
 *  `OGYGIA_ANUMANA=1`, on the Node anumana needs (26.4), so other jobs never load it. The models try
 *  the `bug()` marks in this package's files only with `OGYGIA_ANUMANA_BUGS=1` (the nightly
 *  `anumana bugs` job): every PR's `anumana models` job runs them with `bugs: 'none'`. */
const ANUMANA_BUGS = process.env.OGYGIA_ANUMANA_BUGS === '1' ? {} : ('none' as const);
const ANUMANA_PROJECTS =
	process.env.OGYGIA_ANUMANA === '1'
		? [
				{
					extends: true as const,
					plugins: [(await import('anumana/vite')).anumana({ time: 300_000, bugs: ANUMANA_BUGS })],
					test: {
						name: 'anumana',
						include: ['test/anumana/*.anumana.ts'],
						environment: 'node' as const
					}
				}
			]
		: [];

export default defineConfig({
	...base,
	// (bundled before the first test file loads: found during the run, Vite bundles again and
	// changes the URLs a test file still imports)
	optimizeDeps: { include: ['esm-env'] },
	test: {
		...TEST_TIMEOUTS,
		projects: [
			{
				extends: true,
				test: {
					name: 'node',
					include: ['test/**/*.test.ts'],
					exclude: [...FORMAL_RIG_FILES],
					environment: 'node'
				}
			},
			...ANUMANA_PROJECTS,
			{
				extends: true,
				// `using` lowered as an app's build ships it to browsers without it (WebKit, Safari):
				// the transform's helpers, with the registered dispose symbols the package falls back to
				oxc: { target: 'es2022' },
				test: {
					name: 'browser',
					include: ['test/**/*.test.ts'],
					// (a real Node process of its own: node only)
					exclude: ['test/**/*.node.test.ts'],
					browser: {
						enabled: true,
						headless: true,
						...browsers
					}
				}
			}
		]
	}
});
