import { defineConfig } from 'vitest/config';
import { pluginTests } from '@ogygia/config/vitest';

const base = pluginTests();

/** The LateStream rig's walks from where each planted bug forks and its walks told apart: run only
 *  in the `formal-rig` job (e2e.yml), with `OGYGIA_FORMAL_RIG=1`. */
const FORMAL_RIG_FILES: readonly string[] = [
	'test/formal-late-stream-forks.test.ts',
	'test/formal-late-stream-apart.test.ts'
];

export default defineConfig({
	...base,
	test: {
		...base.test,
		exclude: [
			'**/node_modules/**',
			...(process.env.OGYGIA_FORMAL_RIG === '1' ? [] : FORMAL_RIG_FILES)
		]
	}
});
