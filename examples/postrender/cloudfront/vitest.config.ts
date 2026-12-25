import { sveltekit } from '@sveltejs/kit/vite';
import { ogygia } from 'ogygia/vite';
import { defineConfig } from 'vitest/config';

// The edge half's own tests (src/**/*.test.ts), with the app's plugins: `@ogygia/postrender`'s
// main entry (the backends) loads ogygia's components.
export default defineConfig({
	plugins: [ogygia(), sveltekit()],
	test: { include: ['src/**/*.test.ts'] }
});
