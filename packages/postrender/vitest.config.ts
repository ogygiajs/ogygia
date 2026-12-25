import { defineConfig } from 'vitest/config';
import { pluginTests } from '@ogygia/config/vitest';

const base = pluginTests();

/** The rigs' walks from where each planted bug forks and their walks told apart: run only in the
 *  `formal-rig` job (e2e.yml), with `OGYGIA_FORMAL_RIG=1`. */
const FORMAL_RIG_FILES: readonly string[] = [
	'test/formal-kvs-publish-forks.test.ts',
	'test/formal-kvs-publish-apart.test.ts',
	'test/formal-edge-walk-forks.test.ts',
	'test/formal-edge-walk-apart.test.ts',
	'test/formal-stored-page-forks.test.ts',
	'test/formal-stored-page-apart.test.ts',
	'test/formal-tag-index-forks.test.ts',
	'test/formal-tag-index-apart.test.ts',
	// (PageFresh's walks too: about 640,000 steps, minutes, too long for `check`)
	'test/formal-page-fresh.test.ts',
	'test/formal-page-fresh-forks.test.ts',
	'test/formal-page-fresh-apart.test.ts'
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
