import { defineConfig } from 'vitest/config';
import { pluginTests } from '@ogygia/config/vitest';
import { anumana_server } from '@ogygia/config/anumana';

const base = pluginTests();

/** The StoredPage and TagIndex rigs' walks from where each planted bug forks and its walks told apart: run
 *  only in the `formal-rig` job (e2e.yml), with `OGYGIA_FORMAL_RIG=1`. */
const FORMAL_RIG_FILES: readonly string[] = [
	'test/formal-stored-page-forks.test.ts',
	'test/formal-stored-page-apart.test.ts',
	'test/formal-tag-index-forks.test.ts',
	'test/formal-tag-index-apart.test.ts'
];

/** The anumana models: run only in the `anumana` job (e2e.yml), with `OGYGIA_ANUMANA=1`, on the
 *  Node anumana needs (26.4), so other jobs never load it. Their project is then the only one, and
 *  anumana's loader loads their code as the server does (@ogygia/config/anumana). */
const ANUMANA = process.env.OGYGIA_ANUMANA === '1';
const ANUMANA_TEST = ANUMANA
	? {
			include: [],
			projects: [
				{
					extends: true as const,
					plugins: [(await import('anumana/vite')).anumana({ time: 300_000 })],
					test: {
						name: 'anumana',
						include: ['test/anumana/*.anumana.ts'],
						environment: 'node' as const
					}
				}
			]
		}
	: {};

export default defineConfig({
	...base,
	plugins: [...(base.plugins ?? []), ...(ANUMANA ? [anumana_server()] : [])],
	test: {
		...base.test,
		...ANUMANA_TEST,
		exclude: [
			'**/node_modules/**',
			...(process.env.OGYGIA_FORMAL_RIG === '1' ? [] : FORMAL_RIG_FILES)
		]
	}
});
