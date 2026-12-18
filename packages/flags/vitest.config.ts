import { configDefaults, defineConfig, mergeConfig } from 'vitest/config';
import { pluginTests } from '@ogygia/config/vitest';

/** The FlagDecide rig's walks from where each planted bug forks and its walks told apart: run only
 *  in the `formal-rig` job (e2e.yml), with `OGYGIA_FORMAL_RIG=1`. */
const FORMAL_RIG_FILES = [
	'test/formal-flag-decide-forks.test.ts',
	'test/formal-flag-decide-apart.test.ts'
];

export default mergeConfig(
	defineConfig(pluginTests()),
	defineConfig({
		test: {
			exclude: [
				...configDefaults.exclude,
				...(process.env.OGYGIA_FORMAL_RIG === '1' ? [] : FORMAL_RIG_FILES)
			]
		}
	})
);
