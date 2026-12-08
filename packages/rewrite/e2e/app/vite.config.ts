import { sveltekit } from '@sveltejs/kit/vite';
import { ogygia } from 'ogygia/vite';
import { rewrite } from '@ogygia/rewrite/vite';
import { defineConfig } from 'vite';

// THE RESTORE LAB: @ogygia/rewrite's e2e fixture app. Every page runs a rewrite (a scoped
// web-component render, hooks.server.ts); the router is on, so a navigation morphs restored hosts.
// Built a second time with OGYGIA_LAB_SERVER_DELTA=1 (playwright.delta.config.ts), its server skips a
// region the browser already has (e2e/server-delta.spec.ts).
export default defineConfig({
	plugins: [
		ogygia({ router: process.env.OGYGIA_LAB_SERVER_DELTA === '1' ? { serverDelta: true } : true }),
		rewrite(),
		sveltekit()
	]
});
