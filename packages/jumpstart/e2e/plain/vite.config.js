import { sveltekit } from '@sveltejs/kit/vite';
import { ogygia } from 'ogygia/vite';
import { jumpstart } from '@ogygia/jumpstart';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [ogygia(), ...(process.env.JUMPSTART ? [jumpstart()] : []), sveltekit()]
});
