import { sveltekit } from '@sveltejs/kit/vite';
import { ogygia } from 'ogygia/vite';
import { datashake } from '@ogygia/datashake/vite';
import { flags } from '@ogygia/flags/vite';
import { federation } from '@ogygia/federation/vite';
import { router } from '@ogygia/router/vite';
import { defineConfig } from 'vite';

// (the page store has no Vite plugin: it is wired where the request is, in src/hooks.server.ts)
export default defineConfig({
	plugins: [ogygia(), datashake(), flags(), federation(), router(), sveltekit()]
});
