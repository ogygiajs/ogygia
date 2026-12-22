import { fileURLToPath } from 'node:url';
import { configDefaults, defineConfig, mergeConfig } from 'vitest/config';
import { pluginTests } from '@ogygia/config/vitest';

/** The flags rigs' walks from where each planted bug forks and its walks told apart: run only in
 *  the `formal-rig` job (e2e.yml), with `OGYGIA_FORMAL_RIG=1`. */
const FORMAL_RIG_FILES = [
	'test/formal-batch-ask-forks.test.ts',
	'test/formal-batch-ask-apart.test.ts',
	'test/formal-experiment-floor-forks.test.ts',
	'test/formal-experiment-floor-apart.test.ts',
	'test/formal-stored-assignment-forks.test.ts',
	'test/formal-stored-assignment-apart.test.ts',
	'test/formal-flag-decide-forks.test.ts',
	'test/formal-flag-decide-apart.test.ts',
	'test/formal-first-visit-race-forks.test.ts',
	'test/formal-first-visit-race-apart.test.ts'
];

export default mergeConfig(
	defineConfig(pluginTests()),
	defineConfig({
		resolve: {
			alias: {
				'virtual:ogygia/flags-members': fileURLToPath(
					new URL('test/members-stub.ts', import.meta.url)
				)
			}
		},
		test: {
			exclude: [
				...configDefaults.exclude,
				...(process.env.OGYGIA_FORMAL_RIG === '1' ? [] : FORMAL_RIG_FILES)
			]
		}
	})
);
