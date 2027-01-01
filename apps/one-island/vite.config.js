import { sveltekit } from '@sveltejs/kit/vite';
import { ogygia } from 'ogygia/vite';
import { devtools } from '@ogygia/devtools/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [
		ogygia({ router: false }),
		...(process.env.OGYGIA_SIZE_DEVTOOLS === 'off'
			? [devtools({ dock: false, profiler: false })]
			: []),
		sveltekit()
	]
});
