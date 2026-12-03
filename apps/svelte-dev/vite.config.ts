import { sveltekit } from '@sveltejs/kit/vite';
import { ogygia } from 'ogygia/vite';
import { content } from '@ogygia/content/vite';
import { imagetools } from 'vite-imagetools';
import { defineConfig } from 'vite';
import { rehypeAdmonitions } from './src/lib/markdown/admonitions.ts';
import { expandTypes } from './src/lib/markdown/expand-types.ts';
import { infostring, inline_markers, slash_meta } from '@ogygia/content/markdown';
import { JsToTs } from './src/lib/markdown/js-to-ts.ts';
import { twoslash_strip } from './src/lib/markdown/twoslash-strip.ts';

// svelte-dev — the svelte.dev stress test. Its docs come from the ACTUAL source repos via
// `import.meta.og.loader.git()` (see src/lib/topics.ts). Everything svelte.dev-specific is a
// VALUE plugged into ogygia's contracts: the admonition rehype pass, the `+++/---` markers,
// `/// file:` meta, the twoslash directive strip, and the JS↔TS variant generator. The code colors
// are CSS (tokens.css supplies the `--twp-*` palette).

export default defineConfig({
	resolve: { dedupe: ['@sveltejs/kit'] },
	plugins: [
		// The hero machine: multi-format responsive sources, exactly svelte.dev's setup.
		imagetools(),
		ogygia(),
		content({
			markdown: {
				// The corpus is pure-static markdown → serialized regions: each doc compiles to one
				// plain-HTML string (data, not template source), bodies arrive pre-baked, and the
				// fence cache holds plain HTML.
				region: true,
				// `enforce: 'pre'` — the expanded reference sections (headings, fences) flow through
				// the TOC/anchor/code-id/link passes exactly as if hand-authored.
				remark: [{ enforce: 'pre', plugin: expandTypes }],
				rehype: [rehypeAdmonitions],
				code: {
					// Twoslash's `@errors` / `@filename` / `---cut---` directives are stripped (no
					// hovers until the highlighter runs twoslash), then the `+++/---` markers taken.
					meta: [
						infostring(),
						slash_meta(),
						twoslash_strip(),
						inline_markers({ classes: { add: 'highlight add', remove: 'highlight remove' } })
					],
					variants: [new JsToTs()],
					cacheSalt: 'sd-twinkleplop1'
				}
			}
		}),
		sveltekit()
	]
});
