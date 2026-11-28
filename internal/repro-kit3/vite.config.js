// SvelteKit 3: the project config is passed to `sveltekit()` (a svelte.config.js is an error).
// `REPRO_PATHS` (the second build's): Kit's `paths` option, as JSON. `REPRO_PLUGIN` (the third's): a
// plugin whose browser half loads a module that reads the public env (./plugin).
import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { definePlugin, ogygia } from 'ogygia/vite';
import { defineConfig } from 'vite';

const late_reader = () =>
	definePlugin({
		name: 'repro-late-reader',
		client: new URL('./plugin/client.js', import.meta.url).href
	});

export default defineConfig({
	plugins: [
		ogygia(),
		...(process.env.REPRO_PLUGIN ? [late_reader()] : []),
		sveltekit({
			adapter: adapter(),
			...(process.env.REPRO_PATHS ? { paths: JSON.parse(process.env.REPRO_PATHS) } : {}),
			compilerOptions: { experimental: { async: true } },
			experimental: { remoteFunctions: true }
		})
	]
});
