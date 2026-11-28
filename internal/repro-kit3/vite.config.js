// SvelteKit 3: the project config is passed to `sveltekit()` (a svelte.config.js is an error).
// `REPRO_PATHS` (the second build's): Kit's `paths` option, as JSON.
import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { ogygia } from 'ogygia/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [
		ogygia(),
		sveltekit({
			adapter: adapter(),
			...(process.env.REPRO_PATHS ? { paths: JSON.parse(process.env.REPRO_PATHS) } : {}),
			compilerOptions: { experimental: { async: true } },
			experimental: { remoteFunctions: true }
		})
	]
});
