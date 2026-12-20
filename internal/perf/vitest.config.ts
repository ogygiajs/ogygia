import { defineConfig } from 'vitest/config';
import { package_macros } from 'ogygia-internal-macros/plugin';

export default defineConfig({
	plugins: [package_macros(new URL('.', import.meta.url))],
	test: { environment: 'node', include: ['test/**/*.test.ts'] }
});
