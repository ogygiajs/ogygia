import { defineConfig } from 'vitest/config';
import { pluginTests } from '@ogygia/config/vitest';

const base = pluginTests();

/** The StoredPage and TagIndex rigs' walks from where each planted bug forks and its walks told apart: run
 *  only in the `formal-rig` job (e2e.yml), with `OGYGIA_FORMAL_RIG=1`. */
const FORMAL_RIG_FILES: readonly string[] = [
	'test/formal-stored-page-forks.test.ts',
	'test/formal-stored-page-apart.test.ts',
	'test/formal-tag-index-forks.test.ts',
	'test/formal-tag-index-apart.test.ts'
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
