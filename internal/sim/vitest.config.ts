import { defineConfig } from 'vitest/config';
import { package_macros } from 'ogygia-internal-macros/plugin';

export default defineConfig({
	plugins: [package_macros(new URL('.', import.meta.url))],
	test: {
		// (.scratch: a shrink's test and hand probes, gitignored; `vitest run .scratch/found/<name>`)
		include: ['test/**/*.test.ts', '.scratch/**/*.test.ts'],
		// a tab's modules run as vm.SourceTextModule (src/modules.ts)
		pool: 'forks',
		execArgv: ['--experimental-vm-modules', '--no-warnings'],
		testTimeout: 120_000
	}
});
