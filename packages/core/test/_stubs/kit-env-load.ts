// The import of `env.js` that the `ogygia:boot/kit-env` stub's reader runs (the real one is the
// compiler's text): its own file, so a test can mock it while another drops the reader's.
import { kit_env_url } from '../../src/runtime/kit-env.ts';

const AT = { base: '/test/browser/fixtures', app_dir: 'kit-app', assets: '' };
export const load_module = (query: string): Promise<unknown> =>
	import(/* @vite-ignore */ kit_env_url(AT, import.meta.url, location.origin) + query);
