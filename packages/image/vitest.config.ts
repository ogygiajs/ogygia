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

export default defineConfig({
	...config,
	test: {
		...config.test,
		exclude: [...configDefaults.exclude, ...(process.env.IMAGE_E2E_KIT3 ? [] : REAL_BUILDS)]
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
