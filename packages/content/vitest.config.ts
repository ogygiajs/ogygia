import { defineConfig } from 'vitest/config';
import { anumana_project, browser_runs, pluginTests, TEST_TIMEOUTS } from '@ogygia/config/vitest';

const browsers = await browser_runs();

const base = pluginTests();
/** The anumana models: run only in the `anumana` job (e2e.yml), with `OGYGIA_ANUMANA=1`, on the
 *  Node anumana needs (26.4), so other jobs never load it. */
const ANUMANA_PROJECTS =
	process.env.OGYGIA_ANUMANA === '1'
		? [anumana_project((await import('anumana/vite')).anumana({ time: 300_000 }))]
		: [];

/** The ContentCollection rig's walks from where each planted bug forks and its walks told apart:
 *  run only in the `formal-rig` job (e2e.yml), with `OGYGIA_FORMAL_RIG=1`. */
const FORMAL_RIG_FILES: readonly string[] = [
	'test/formal-content-collection-forks.test.ts',
	'test/formal-content-collection-apart.test.ts'
];

// Two projects (three with the models), one config:
//
// - `node`    the package's unit and dev-server tests (pluginTests: core's stubs, the Svelte plugin).
// - `anumana` the models (with `OGYGIA_ANUMANA=1` only).
// - `browser` the site kit's components mounted in a real browser (Vitest browser mode, Playwright
//             chromium): what a component holds in the page (listeners, timers, observers) only a
//             browser tells the truth about.
export default defineConfig({
	...base,
	// The browser tests' dependencies, bundled before the first test file loads. Found during the
	// run instead, they made Vite bundle again and change their URLs under a test file still
	// importing the old ones ("Failed to import test file", seen in Firefox and Chromium on CI).
	optimizeDeps: { include: ['@orama/orama', 'bits-ui', 'esm-env', 'svelte > clsx'] },
	test: {
		...TEST_TIMEOUTS,
		projects: [
			{
				extends: true,
				test: {
					name: 'node',
					include: ['test/**/*.test.ts'],
					exclude: [
						'test/browser/**',
						'**/node_modules/**',
						...(process.env.OGYGIA_FORMAL_RIG === '1' ? [] : FORMAL_RIG_FILES)
					],
					environment: 'node',
					setupFiles: ['./test/_build-cache.ts']
				}
			},
			...ANUMANA_PROJECTS,
			{
				extends: true,
				test: {
					name: 'browser',
					include: ['test/browser/**/*.test.ts'],
					exclude: ['**/*.anumana.*'],
					setupFiles: ['./test/browser/_no-real-workers.ts'],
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
