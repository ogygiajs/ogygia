import { diff_markers, infostring, inline_markers } from '@ogygia/content/markdown';
import type { ContentOptions } from '@ogygia/content/vite';
import { tables } from './tables.ts';

/** The site's `content()` options: the docs pages' markdown, and the /playground sub-app's preset. */
export const docs_content: ContentOptions = {
	markdown: {
		wrapperClass: 'code-only',
		code: { meta: [infostring(), diff_markers(), inline_markers()] },
		parsePlugins: [tables]
	},
	presets: {
		playground: {
			markdown: {
				overrides: true,
				wrapperClass: 'code-only',
				code: {},
				parsePlugins: []
			}
		}
	}
};
