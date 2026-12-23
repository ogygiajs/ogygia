import { fileURLToPath } from 'node:url';
import { configDefaults, defineConfig } from 'vitest/config';
import { pluginTests, stub_aliases } from '@ogygia/config/vitest';

const config = pluginTests();

// Real builds and rebuilds: the e2e job runs these files (package.json `e2e`), one package at a
// time, not `check`, which runs other packages' tests beside this one's.
const REAL_BUILDS: readonly string[] = [
	'test/kit3-watch-failed.test.ts',
	'test/kit-build-races.test.ts'
];

/** The ImageBuildEnd rig's walks from where each planted bug forks and its walks told apart: run
 *  only in the `formal-rig` job (e2e.yml), with `OGYGIA_FORMAL_RIG=1`. */
const FORMAL_RIG_FILES: readonly string[] = [
	'test/formal-image-build-end-forks.test.ts',
	'test/formal-image-build-end-apart.test.ts'
];

/** The anumana models: run only in the `anumana` job (e2e.yml), with `OGYGIA_ANUMANA=1`, on the
 *  Node anumana needs (26.4), so other jobs never load it. Their project is then the only one. */
const ANUMANA_TEST =
	process.env.OGYGIA_ANUMANA === '1'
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
	...config,
	test: {
		...config.test,
		...ANUMANA_TEST,
		exclude: [
			...configDefaults.exclude,
			...(process.env.IMAGE_E2E_KIT3 ? [] : REAL_BUILDS),
			...(process.env.OGYGIA_FORMAL_RIG === '1' ? [] : FORMAL_RIG_FILES)
		]
	},
	resolve: {
		alias: [
			...stub_aliases(),
			{
				find: /^virtual:ogygia-image\/maker$/,
				replacement: fileURLToPath(new URL('./src/makers/sharp.ts', import.meta.url))
			},
			{
				find: /^virtual:ogygia-image\/remote$/,
				replacement: fileURLToPath(new URL('./src/remote-off.ts', import.meta.url))
			},
			{
				find: /^virtual:ogygia-image\/cards$/,
				replacement: fileURLToPath(new URL('./src/cards/none.ts', import.meta.url))
			},
			{
				find: /^virtual:ogygia-image\/namer$/,
				replacement: fileURLToPath(new URL('./src/namers/endpoint.ts', import.meta.url))
			}
		]
	}
});
