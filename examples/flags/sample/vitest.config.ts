import { sveltekit } from '@sveltejs/kit/vite';
import { flags } from '@ogygia/flags/vite';
import { ogygia } from 'ogygia/vite';
import { defineConfig } from 'vitest/config';

// (Kit's `$env/dynamic/private` is read from the environment when the config loads)
process.env.FLAGS_SECRET ??= 'a-test-flags-secret-of-at-least-32-chars';

// The app's own tests (src/**/*.test.ts): flags() serves the members module `flags.catalog()` reads.
export default defineConfig({
	plugins: [ogygia(), flags(), sveltekit()],
	test: { include: ['src/**/*.test.ts'] }
});
