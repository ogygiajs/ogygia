import type { Plugin as VitePlugin } from 'vite';
import { stamp_folder_roots } from '../macros/loaders.ts';

export { stamp_folder_roots };

const SCRIPT_RE = /\.(ts|js|mjs|mts|cts)$/;

/** Stamps each hand-written `folder(import.meta.glob(…))` with its glob's root before Vite's glob
 *  plugin rewrites the glob (`stamp_folder_roots`). */
export function content_folder_roots(): VitePlugin {
	return {
		name: '@ogygia/content:folder-roots',
		enforce: 'pre',
		transform(code, id) {
			const file = id.split('?')[0]!;
			if (!SCRIPT_RE.test(file) || file.includes('/node_modules/')) return null;
			const out = stamp_folder_roots(code, file);
			return out === null ? null : { code: out, map: null };
		}
	};
}
