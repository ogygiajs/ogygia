import { defineConfig } from 'vitest/config';
import { package_macros } from 'ogygia-internal-macros/plugin';

// The harness's own tests: plain node, real child processes and ports.
export default defineConfig({
	plugins: [package_macros(new URL('.', import.meta.url))],
	test: { include: ['test/**/*.test.ts'], environment: 'node' }
});
