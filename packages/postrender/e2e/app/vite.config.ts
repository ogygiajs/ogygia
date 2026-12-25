import { sveltekit } from '@sveltejs/kit/vite';
import { ogygia } from 'ogygia/vite';
import { defineConfig } from 'vite';

// The page store needs no plugin of its own: `postrender()` is passed to `ogygia.handle`
// (src/hooks.server.ts).
export default defineConfig({ plugins: [ogygia(), sveltekit()] });
