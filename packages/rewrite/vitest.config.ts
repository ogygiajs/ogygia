import { defineConfig } from 'vitest/config';
import { browser_runs, pluginTests, TEST_TIMEOUTS } from '@ogygia/config/vitest';

// The server half (the marks, the settle, the region splitter) runs in node; the restorer, which
// moves real DOM, runs in real browsers (`test/browser`).
const base = pluginTests();
const browsers = await browser_runs();

/** A browser project whose files run with some of the realm's chunks lost: `load` answers for a
 *  chunk by its file name (`restore.ts`, `messages.ts`). */
function chunks(name: string, load: (file: string) => Promise<never> | undefined) {
	return {
		extends: true as const,
		plugins: [
			{
				name,
				load(id: string) {
					const file = id.split('/rewrite/src/')[1]?.split('?')[0];
					return file === undefined ? undefined : load(file);
				}
			}
		],
		test: {
			name,
			include: [`test/${name}/**/*.test.ts`],
			browser: {
				enabled: true,
				headless: true,
				...browsers,
				instances: browsers.instances.map((i) => ({ ...i }))
			}
		}
	};
}

const lost = (what: string) => Promise.reject(new Error(`the ${what} chunk did not load`));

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
					exclude: ['test/browser*/**', '**/node_modules/**'],
					environment: 'node'
				}
			},
			{
				extends: true,
				test: {
					name: 'browser',
					include: ['test/browser/**/*.test.ts'],
					browser: { enabled: true, headless: true, ...browsers }
				}
			},
			chunks('browser-chunk-lost', (file) => {
				if (file === 'messages.ts') return lost('messages');
				if (file === 'restore.ts') return lost('restorer');
			}),
			chunks('browser-chunk-stall', (file) => {
				if (file === 'messages.ts') return new Promise<never>(() => {});
				if (file === 'restore.ts') return lost('restorer');
			}),
			chunks('browser-restorer-lost', (file) => {
				if (file === 'restore.ts') return lost('restorer');
			})
		]
	}
});
