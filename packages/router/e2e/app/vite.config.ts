import { sveltekit } from '@sveltejs/kit/vite';
import { ogygia } from 'ogygia/vite';
import { router } from '@ogygia/router/vite';
import { datashake } from '@ogygia/datashake/vite';
import { devtools } from '@ogygia/devtools/vite';
import { defineConfig } from 'vite';

// @ogygia/router's e2e fixture app: the server router behind /rtr (and the distributed table
// repro-island-pkg ships, e2e/island-pkg). datashake(): a router page's seed is shaped like a Kit
// page's (e2e/router-seed.spec.ts). devtools(): its switch sets a cookie in ogygia's handle, ahead
// of a table served from the hook (e2e/hook-mode.spec.ts).
export default defineConfig({
	plugins: [ogygia(), router(), datashake(), devtools(), sveltekit()]
});
