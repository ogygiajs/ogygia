import { defineConfig } from 'vitest/config';
import { package_sources_macros } from '@ogygia/config/vitest';

export default defineConfig({
	plugins: package_sources_macros(),
	test: { include: ['test/**/*.test.ts'], testTimeout: 120_000 }
});
