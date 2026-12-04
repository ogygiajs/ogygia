import { sveltekit } from '@sveltejs/kit/vite';
import { ogygia } from 'ogygia/vite';
import { content } from '@ogygia/content/vite';
import { imagetools } from 'vite-imagetools';
import { defineConfig } from 'vite';
import { admonitions } from './src/lib/markdown/admonitions.ts';
import { expandTypes } from './src/lib/markdown/expand-types.ts';
import { commonmark } from './src/lib/markdown/commonmark.ts';
import { infostring, inline_markers, slash_meta } from '@ogygia/content/markdown';
import { JsToTs } from './src/lib/markdown/js-to-ts.ts';
import { twoslash_highlighters, twoslash_meta } from './src/lib/markdown/twoslash.ts';
import { create_highlight, load_default_languages } from 'mdsvex/highlight';

const plain = create_highlight({ languages: await load_default_languages() });

// svelte-dev — the svelte.dev stress test. Its docs come from the ACTUAL source repos via
// `import.meta.og.loader.git()` (see src/lib/topics.ts). Everything svelte.dev-specific is a
// VALUE plugged into ogygia's contracts: the reference-page codegen, the admonition parse plugin,
// the `+++/---` markers, `/// file:` meta, twoslash on every script fence that type-checks, and
// the JS↔TS variant generator. The code colors are CSS (tokens.css supplies the `--twp-*`
// palette).

export default defineConfig({
	resolve: { dedupe: ['@sveltejs/kit'] },
	plugins: [
		// The hero machine: multi-format responsive sources, exactly svelte.dev's setup.
		imagetools(),
		ogygia(),
		commonmark(),
		expandTypes(),
		content({
			markdown: {
				// The corpus is pure-static markdown → serialized regions: each doc compiles to one
				// plain-HTML string (data, not template source), bodies arrive pre-baked, and the
				// fence cache holds plain HTML.
				region: true,
				parsePlugins: [admonitions],
				highlight: { twoslash: twoslash_highlighters(plain) },
				code: {
					meta: [
						infostring(),
						slash_meta(),
						twoslash_meta(),
						inline_markers({ classes: { add: 'highlight add', remove: 'highlight remove' } })
					],
					variants: [new JsToTs()],
					cacheSalt: 'sd-twinkleplop4'
				}
			}
		}),
		sveltekit()
	]
});
