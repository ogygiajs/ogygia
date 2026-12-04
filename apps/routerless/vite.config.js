import { sveltekit } from '@sveltejs/kit/vite';
import { ogygia } from 'ogygia/vite';
import { defineConfig } from 'vite';

// AN APP WITH THE ROUTER OFF: the browser owns navigation, and a page's data still refreshes in
// place (a remote form's success, `invalidateAll()`). Its one user is
// apps/palaestra/e2e/routerless.spec.ts.
export default defineConfig({
	plugins: [ogygia({ router: false }), sveltekit()]
});
