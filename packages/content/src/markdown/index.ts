/**
 * Opinionated markdown for Kit content apps: mdsvex 1.x, with its twinkleplop highlighter.
 *
 * Drop into `svelte.config.js` — discovery stays `import.meta.glob` + `format: mdsvex`.
 *
 * ```js
 * import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
 * import { preprocess, extensions } from '@ogygia/content/vite';
 *
 * export default { extensions: extensions(), preprocess: [...preprocess(), vitePreprocess()] };
 * ```
 */

import type { PreprocessorGroup } from 'svelte/compiler';
import type { MathOptions } from 'mdsvex/math';
import type { MathRenderer, ParsePlugin, TemplateOptions } from 'mdsvex/compile';
import { bridge } from '../bridge.ts';
import type { MarkdownHighlightOptions } from './highlight.ts';
import type { MetaParser, VariantGenerator } from './code.ts';
import { OgygiaError } from '../messages/build.ts';
import { extensions, markdown_group, MARKDOWN_GROUP_NAME } from './preprocess.ts';

export { infostring, slash_meta } from './code.ts';
export { diff_markers, inline_markers } from './markers.ts';
export type { InlineMarkerOptions } from './markers.ts';
export type { Fence, MetaParser, VariantGenerator, Variant } from './code.ts';
export type { MarkdownHighlightOptions } from './highlight.ts';

export { extensions } from './preprocess.ts';

/**
 * The CODE fence pipeline config — one bag for the whole fence dialect. Core knows CONTRACTS, not
 * features: each slot takes imported adapter VALUES, never feature flags.
 */
export type CodeOptions = {
	/** Fence-meta parsers (LAYER). Default `[infostring()]`; add `slash_meta()` for `/// file:`,
	 *  `diff_markers()` / `inline_markers()` for the `+++` / `---` dialects. */
	meta?: MetaParser[];
	/** Variant generators (RACE) — one authored fence → N switchable versions (a JS↔TS converter,
	 *  package-manager tabs, …). App-authored values; core ships the contract, not the features. */
	variants?: VariantGenerator[];
	/**
	 * Folded into the cache address. The cache follows: each parse plugin's, meta parser's and
	 * variant generator's OWN source text and its options; the files a parse plugin names with
	 * `ctx.depend`; the app's lockfile; and the Vite and Svelte config files at the app's root. It
	 * stops there. It does not see a helper a local plugin imports from another file, options built
	 * in a file other than those configs, or an environment value. Bump this when you change any of
	 * those, or the cache serves the output of the old code.
	 */
	cacheSalt?: string;
};
export type { Heading } from '../index.ts';
export { highlight } from './highlight.ts';
export { slugify } from './slug.ts';
export { parseFrontmatter } from './frontmatter.ts';
export type { FrontmatterResult } from './frontmatter.ts';

/** Which headings reach `metadata.headings`. */
export type HeadingsOptions = {
	/** Shallowest depth to collect (default 2). */
	minDepth?: 2 | 3 | 4;
	/** Deepest depth to collect (default 4). */
	maxDepth?: 2 | 3 | 4;
};

export type MarkdownOptions = MarkdownHighlightOptions & {
	/**
	 * Enable pandoc-style `## Title {#id}` heading ids (default `true`).
	 */
	headingIds?: boolean;
	/**
	 * Collect h2–h4 into `metadata.headings` (auto-slugging ids that lack `{#id}`) so `render()`
	 * can hand consumers a TOC. Default `true`. Pass an options object to tune the depth range.
	 */
	headings?: boolean | HeadingsOptions;
	/**
	 * Render overridable markdown elements through the ogygia slot so an ogygia site's `components`
	 * map can replace how they render (id-form links, optimized images, custom code, …). `true` uses
	 * the default tag set (`a`, `img`, `code`); pass `{ tags }` to widen. Off by default — a
	 * non-ogygia content app must not carry the slot. The component VALUES live in `site()`.
	 */
	overrides?: boolean | { tags?: string[] };
	/**
	 * VitePress-compatible custom containers — `::: tip`, `::: warning`, `::: danger`, `::: info`,
	 * `::: note`, `::: caution`, `::: important`, and collapsible `::: details` (optional title on the
	 * open line). Default `true`; only fires on `::: ` syntax, so it's inert otherwise.
	 */
	containers?: boolean;
	/**
	 * Markdown-native tab groups — `::: code-group` (VitePress-style, `[label]` on each fence) and
	 * `::: tabs` (one tab per `== Label`). Rewritten to `<TabGroup>`/`<Tab>` with the components
	 * auto-injected, so authors need no imports. Default `true`; only fires on the opener syntax.
	 */
	tabs?: boolean;
	/** Add a hover permalink `<a>` (link icon) to every heading with an id. Default `true`. */
	headingAnchors?: boolean;
	/** Give every code block a stable content-hash id (`slug-code-<hash>`) so it can be permalinked, in
	 *  the SSR HTML (works on cold load). Default `true`. */
	codeIds?: boolean;
	/**
	 * mdsvex 1.x parse plugins, passed through as mdsvex takes them: they hook into the tree as the
	 * document is parsed, ahead of ogygia's own pass (heading ids, the outline, links, code ids), so
	 * what they add is seen as if it was written. A file a plugin reads with `ctx.depend` (or
	 * `ctx.read`) recompiles the page when it changes.
	 */
	parsePlugins?: ParsePlugin[];
	/**
	 * mdsvex 1.x templates, the successor of `layout`: Svelte components that wrap pages, by name,
	 * as mdsvex takes them (`{ specifier, components?, directives? }`). A page's frontmatter
	 * `template` key picks one; else `selectTemplate`; else `defaultTemplate`; else the `default`
	 * entry.
	 */
	templates?: TemplateOptions['templates'];
	/** The template a page gets when neither its frontmatter nor `selectTemplate` picks one
	 *  (mdsvex's `default_template`). */
	defaultTemplate?: TemplateOptions['default_template'];
	/** Picks the template of a page whose frontmatter names none: a name, `false` for none, or
	 *  `undefined` for the default (mdsvex's `select_template`). */
	selectTemplate?: TemplateOptions['select_template'];
	/**
	 * mdsvex 1.x math, the successor of the remark-math path: a `math` fence renders as display
	 * math and `$…$` code spans as inline math. As mdsvex takes it: `{ renderer: 'temml' | 'katex',
	 * options }` (temml comes with mdsvex, katex is yours to install), a renderer function, or
	 * `false`. Off by default; import the renderer's stylesheet yourself.
	 */
	math?: MathOptions | MathRenderer | false;
	/** The fence pipeline — `{ meta, variants, … }`. See {@link CodeOptions}. */
	code?: CodeOptions;
	/** Override extensions (default `.svx` / `.md`). */
	extensions?: string[];
	/**
	 * Compile pure-static `.md` files to **serialized regions**: the whole document becomes one plain
	 * HTML string in the module script (`__ogygia_region`), the template a single `{@html}` reference —
	 * content crosses into Svelte as DATA, never as template source. A file that is NOT pure static
	 * (islands, `<script>`, component tags, svelte expressions, tabs) keeps the component path
	 * automatically — `.svx` always does. Default `false`.
	 */
	region?: boolean;
};

/**
 * ogygia's svelte preprocessor — mdsvex 1.x (highlighted fences + heading ids) with the island
 * transform composed after it, so islands authored inside `.svx` / `.md` become real islands.
 *
 * Called with **no args** it reads its config from `content({ markdown })`, so all config lives in
 * the one plugin and the svelte config only needs the value-free call (from `@ogygia/content/vite`):
 *
 * ```js
 * extensions: extensions(),
 * preprocess: [...preprocess(), vitePreprocess()],
 * ```
 *
 * Pass options directly to override (`ogygiaPreprocess({ headingAnchors: false })`).
 */
export function ogygiaPreprocess(options?: MarkdownOptions): PreprocessorGroup {
	return markdown_group(options ?? (bridge.markdownConfig as MarkdownOptions | null) ?? {}, null);
}

export declare namespace ogygiaPreprocess {
	export var extensions: readonly ['.svx', '.md'];
}

ogygiaPreprocess.extensions = extensions;

/**
 * The end-of-file marker the ogygia plugin appends to a content-preset module VARIANT
 * (`file.svx?og_preset=name`). vite-plugin-svelte strips the query from the `filename` a
 * preprocessor sees, so the preset name travels in CONTENT instead: the dispatcher below reads it,
 * strips it, and routes to the preset's pipeline — mdsvex never sees the marker.
 */
const PRESET_MARKER_RE = /\n?<!--og_preset:([\w-]+)-->\s*$/;

/**
 * The preset-aware preprocessor `preprocess()` mounts. Without content presets it IS the
 * plain {@link ogygiaPreprocess}. With presets, it dispatches per file: an unmarked file compiles
 * through the default pipeline; a `?og_preset=` variant (marker-tagged by the plugin) compiles
 * through a lazily-built pipeline whose config is the preset's bag merged over the defaults.
 */
export function ogygiaPresetPreprocess(): PreprocessorGroup {
	const default_group = ogygiaPreprocess();
	if (!bridge.contentPresets) return default_group;
	const default_scan = bridge.scan;

	const groups = new Map<string, PreprocessorGroup>();
	const group_for = (preset: string): PreprocessorGroup => {
		let g = groups.get(preset);
		if (!g) {
			const bag = bridge.contentPresets?.[preset];
			if (!bag) {
				throw new OgygiaError('content_preset_unknown_variant', {
					preset,
					configured: Object.keys(bridge.contentPresets ?? {}).join(', ')
				});
			}
			const base = (bridge.markdownConfig as MarkdownOptions | null) ?? {};
			g = ogygiaPreprocess({ ...base, ...bag.markdown } as MarkdownOptions);
			bridge.scan = default_scan;
			groups.set(preset, g);
		}
		return g;
	};

	return {
		name: MARKDOWN_GROUP_NAME,
		async markup(input: { content: string; filename?: string }) {
			const m = PRESET_MARKER_RE.exec(input.content);
			if (!m) return default_group.markup?.(input);
			return group_for(m[1]!).markup?.({ ...input, content: input.content.slice(0, m.index) });
		}
	};
}
