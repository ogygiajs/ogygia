/**
 * Opinionated markdown for Kit content apps: mdsvex 1.x, with its twinkleplop highlighter.
 *
 * Drop into `svelte.config.js` — discovery stays `import.meta.glob` + `format: mdsvex`.
 *
 * ```js
 * import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
 * import { preprocess, extensions } from '@ogygia/content/vite';
 *
 * export default { extensions: extensions(), preprocess: [vitePreprocess(), ...preprocess()] };
 * ```
 */

import fs from 'node:fs';
import { dirname, isAbsolute, relative } from 'node:path';
import type { PreprocessorGroup } from 'svelte/compiler';
import {
	CompilerSession,
	compile_inputs,
	parsed_text,
	type CompileResult,
	type MathRenderer,
	type ParsePlugin,
	type TemplateOptions
} from 'mdsvex/compile';
import type { MathOptions } from 'mdsvex/math';
import { BuildCache, content_css_key } from '@ogygia/compiler';
import { scope } from '@ogygia/machine';
import { bridge } from '../bridge.ts';
import { RegionStore } from '../region-store.ts';
import { transform_containers } from './containers.ts';
import { transform_tabs } from './tabs.ts';
import { parse_yaml } from './frontmatter.ts';
import { error_at } from './text-ranges.ts';
import { module_script, try_region_emit } from './region-emit.ts';
import { app_identity, cache_identity } from './cache-identity.ts';
import { markdown_extensions, type MarkdownExtension } from './extensions.ts';
import { DEFAULT_OVERRIDE_TAGS, document_plugin, SLOT_TAG } from './document.ts';
import { fold_sections, type PageSection } from './sections.ts';
import {
	configure_highlight,
	fence_config_key,
	fence_highlighter,
	get_highlighter,
	highlight_key,
	slotted_pre,
	svelte_blocks,
	type MarkdownHighlightOptions
} from './highlight.ts';
import { CODE_KEYS, MARKDOWN_KEYS, refuse_options } from './options.ts';
import { default_pipeline, type MetaParser, type VariantGenerator } from './code.ts';
import { OgygiaError, warn } from '../messages/build.ts';
import { dedent } from '@ogygia/core/plugin/utils';
export { infostring, slash_meta } from './code.ts';
export { diff_markers, inline_markers } from './markers.ts';
export type { InlineMarkerOptions } from './markers.ts';
export type { Fence, MetaParser, VariantGenerator, Variant } from './code.ts';
export type { MarkdownHighlightOptions } from './highlight.ts';

const BACKSLASH_G = /\\/g;
const TAB_IMPORT_RE = /^\s*import\b[^\n]*\bTab(?:Group)?\b[^\n]*\bfrom\b/m;
const LT_SCRIPT_G = /<(?=\/?(?:script|style))/gi;
const LT_G = /</g;
const CR_G = /\r\n?/g;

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

/** Default file extensions handled by {@link markdown}. */
export const extensions = ['.svx', '.md'] as const;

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

async function load_math(options: MathOptions): Promise<MathRenderer> {
	const m = await import('mdsvex/math');
	return m.load_math(options);
}

function transform_islands(content: string, filename: string): string | null {
	return bridge.transform ? bridge.transform(content, filename) : null;
}

function stamps_of(files: readonly string[]): number[] {
	return files.map((f) => {
		try {
			return fs.statSync(f).mtimeMs;
			// oxlint-disable-next-line ogygia/no-silent-failures -- a file that is gone has no time, and a kept compile that read it compiles again
		} catch {
			return -1;
		}
	});
}

function unchanged(files: readonly string[] | undefined, stamps: readonly number[] | undefined) {
	if (!files?.length) return true;
	const now = stamps_of(files);
	return now.every((t, i) => t !== -1 && t === stamps?.[i]);
}

function source_line(filename: string): string | null {
	const base = filename.replace(BACKSLASH_G, '/').split('/').pop() ?? '';
	if (!base) return null;
	return `export const __ogygia_source = () => import(${JSON.stringify(`./${base}?raw`)}).then((m) => m.default);`;
}

function inject_module(code: string, lines: string[]): string {
	if (!lines.length) return code;
	const block = lines.join('\n');
	const open = module_script(code);
	if (open) return `${code.slice(0, open.text)}\n${block}${code.slice(open.text)}`;
	return dedent`
		<script context="module">
		${block}
		</script>
		${code}
	`;
}

function script_json(value: unknown, all_lt: boolean): string {
	const json = JSON.stringify(value);
	return all_lt ? json.replace(LT_G, '\\u003c') : json.replace(LT_SCRIPT_G, '\\u003c');
}

const page_sections = new BuildCache<PageSection[]>('sections');

function sections_file(doc_key: string): string | null {
	const dir = page_sections.dir();
	return dir === null ? null : `${dir}/${doc_key}.json`;
}

function wrote_sections(file: string, sections: PageSection[]): boolean {
	const tmp = `${file}.${process.pid}.tmp`;
	try {
		fs.writeFileSync(tmp, JSON.stringify(sections));
		fs.renameSync(tmp, file);
		return true;
		// oxlint-disable-next-line ogygia/no-silent-failures -- a sections file the cache cannot write is not imported: the page module holds its sections inline
	} catch {
		return false;
	}
}

function sections_line(page: string, file: string | null, sections: PageSection[]): string {
	if (file === null || !wrote_sections(file, sections))
		return `export const __ogygia_sections = () => Promise.resolve(${script_json(sections, true)});`;
	let spec = file;
	if (isAbsolute(page)) {
		spec = relative(dirname(page), file).replace(BACKSLASH_G, '/');
		if (!spec.startsWith('.')) spec = `./${spec}`;
	}
	return `export const __ogygia_sections = () => import(${JSON.stringify(spec)}).then((m) => m.default);`;
}

function with_metadata(
	code: string,
	frontmatter: Record<string, unknown> | undefined,
	metadata: Record<string, unknown>,
	written: Readonly<Record<string, string>>
): string {
	const fields = Object.entries(metadata).map(
		([k, v]) =>
			`${script_json(k, true)}:${Object.hasOwn(written, k) ? written[k] : script_json(v, true)}`
	);
	const line = `export const metadata = {${fields.join(',')}};`;
	if (frontmatter === undefined) return inject_module(code, [line]);
	const theirs = `export const metadata = ${script_json(frontmatter, false)};`;
	const at = code.indexOf(theirs);
	if (at === -1) throw new OgygiaError('content_markdown_metadata_unread');
	return `${code.slice(0, at)}${line}${code.slice(at + theirs.length)}`;
}

function register_island_scanner(
	run_markup: (content: string, filename: string) => Promise<unknown>,
	exts: readonly string[]
): void {
	bridge.scan = async ({
		root,
		readFile
	}: {
		root: string;
		readFile: (abs: string) => string | null;
	}) => {
		const { readdirSync } = await import('node:fs');
		const { join } = await import('node:path');
		const files: string[] = [];
		const walk = (dir: string) => {
			let entries;
			try {
				entries = readdirSync(dir, { withFileTypes: true });
				// oxlint-disable-next-line ogygia/no-silent-failures -- a folder that cannot be read holds no pages to watch
			} catch {
				return;
			}
			for (const e of entries) {
				if (e.isDirectory()) {
					if (e.name === 'node_modules' || e.name === '.svelte-kit' || e.name === '.git') continue;
					walk(join(dir, e.name));
				} else if (exts.some((x) => e.name.endsWith(x))) {
					files.push(join(dir, e.name));
				}
			}
		};
		walk(join(root, 'src'));
		bridge.contentScan?.close();
		const this_scan = (bridge.contentScan = scope());
		for (const file of files) {
			const raw = readFile(file);
			if (raw == null) continue;
			const res = await run_markup(raw, file);
			if (res && typeof (res as { code?: unknown }).code === 'string')
				bridge.contentModules.add([file, (res as { code: string }).code], this_scan);
		}
	};
}

type Kept = { code: string; deps?: string[]; stamps?: number[] };

/**
 * ogygia's svelte preprocessor — mdsvex 1.x (highlighted fences + heading ids) with the island
 * transform composed after it, so islands authored inside `.svx` / `.md` become real islands.
 *
 * Called with **no args** it reads its config from `content({ markdown })`, so all config lives in
 * the one plugin and the svelte config only needs the value-free call (from `@ogygia/content/vite`):
 *
 * ```js
 * extensions: extensions(),
 * preprocess: [vitePreprocess(), ...preprocess()],
 * ```
 *
 * Pass options directly to override (`ogygiaPreprocess({ headingAnchors: false })`).
 */
export function ogygiaPreprocess(options?: MarkdownOptions): PreprocessorGroup {
	const given = options ?? (bridge.markdownConfig as MarkdownOptions | null) ?? {};
	refuse_options(given, 'markdown.', MARKDOWN_KEYS);
	refuse_options(given.code, 'markdown.code.', CODE_KEYS);
	const {
		headingIds = true,
		headings = true,
		overrides = false,
		containers = true,
		tabs = true,
		headingAnchors = true,
		codeIds = true,
		parsePlugins = [],
		templates,
		defaultTemplate,
		selectTemplate,
		math = false,
		code,
		extensions: exts = [...extensions],
		region: region_mode = false,
		wrapperClass,
		highlight
	} = given;

	let override_tags: readonly string[] = [];
	if (overrides === true) override_tags = DEFAULT_OVERRIDE_TAGS;
	else if (overrides) override_tags = overrides.tags ?? DEFAULT_OVERRIDE_TAGS;

	const cfg = configure_highlight({ wrapperClass, highlight });
	const pipeline = {
		meta: code?.meta ?? default_pipeline().meta,
		variants: code?.variants ?? []
	};
	const outline = headings
		? {
				min: (typeof headings === 'object' ? headings.minDepth : undefined) ?? 2,
				max: (typeof headings === 'object' ? headings.maxDepth : undefined) ?? 4
			}
		: null;

	let math_renderer: MathRenderer | false | null = null;
	let installed: string | null = null;
	const installed_now = (): string => (installed ??= app_identity());
	let fixed_sig: string | null = null;
	let config_key: string[] | null = null;
	const doc_cache = new BuildCache<Kept>('markup');
	const docs_store = new RegionStore('docs');
	const doc_sig = (extensions_now: readonly MarkdownExtension[]) => {
		fixed_sig ??= [
			String(region_mode),
			String(headingIds),
			JSON.stringify(outline),
			JSON.stringify(override_tags),
			String(containers),
			String(tabs),
			String(headingAnchors),
			String(codeIds),
			cache_identity(parsePlugins),
			cache_identity({ templates, defaultTemplate, selectTemplate, math }),
			highlight_key(cfg),
			String(cfg.wrapperClass),
			installed_now(),
			cache_identity(pipeline.meta),
			pipeline.variants.map((g) => `${g.pref.name}:${cache_identity(g.generate)}`).join(','),
			code?.cacheSalt ?? ''
		].join('\0');
		return [
			fixed_sig,
			pipeline.variants.map((g) => g.cache_key ?? '').join(','),
			extensions_now.map((e) => `${e.name}:${e.cache_key()}`).join(',')
		].join('\0');
	};

	const group: PreprocessorGroup = {
		name: 'ogygia-markdown',
		async markup(input: { content: string; filename?: string }) {
			const path = (input.filename ?? '').split('?')[0]!;
			if (!exts.some((x) => path.endsWith(x))) return undefined;
			const filename = input.filename ?? '';

			const extensions_now = markdown_extensions();
			await Promise.all(pipeline.variants.map((g) => g.ready?.() ?? Promise.resolve()));
			const doc_key = docs_store.key([
				doc_sig(extensions_now),
				content_css_key(path),
				input.content
			]);
			const hit = doc_cache.get(doc_key);
			const kept_sections = sections_file(doc_key);
			if (
				hit &&
				unchanged(hit.deps, hit.stamps) &&
				(kept_sections === null || fs.existsSync(kept_sections))
			)
				return { code: hit.code, map: undefined, dependencies: hit.deps };

			let raw = input.content;
			let inject_tabs = false;
			if (tabs) {
				const t = transform_tabs(raw);
				raw = t.code;
				inject_tabs = t.used && !TAB_IMPORT_RE.test(raw);
			}
			if (containers) raw = transform_containers(raw);

			const doc = document_plugin(raw.replace(CR_G, '\n'), {
				file: path,
				heading_ids: headingIds,
				headings: outline,
				anchors: headingAnchors,
				code_ids: codeIds,
				overrides: override_tags
			});
			config_key ??= fence_config_key(cfg, pipeline, code?.cacheSalt, installed_now());
			let result: CompileResult;
			let sections: PageSection[];
			try {
				const blocks = svelte_blocks(
					fence_highlighter(
						await get_highlighter(cfg),
						cfg,
						pipeline,
						config_key,
						doc.facts.code_id
					)
				);
				const highlighter = override_tags.includes('pre') ? slotted_pre(blocks) : blocks;
				math_renderer ??= typeof math === 'object' ? await load_math(math) : math;
				const session = new CompilerSession();
				const inputs = compile_inputs({
					filename: path,
					parse_plugins: [
						...parsePlugins,
						...extensions_now.flatMap((e) => e.parse ?? []),
						doc.plugin
					],
					highlight: highlighter,
					math: math_renderer,
					templates,
					default_template: defaultTemplate,
					select_template: selectTemplate,
					frontmatter: {
						parse: (fm: string) => {
							const data = parse_yaml(fm);
							return data && typeof data === 'object' && !Array.isArray(data)
								? (data as Record<string, unknown>)
								: {};
						}
					}
				});
				const parsed = session.parse(raw, inputs);
				await session.settle(parsed);
				sections = fold_sections(
					parsed_text(parsed, { code_blocks: false }).sections,
					outline ? doc.facts.headings : []
				);
				result = session.render(parsed, inputs);
			} catch (e) {
				if (e instanceof OgygiaError) throw e;
				throw new OgygiaError('content_markdown_compile_failed', {
					file: path,
					...error_at(e),
					message: e instanceof Error ? e.message : String(e)
				});
			}
			for (const w of result.warnings ?? []) {
				warn('content_markdown_warning', {
					file: path,
					line: w.start.line,
					column: w.start.column,
					code: w.code,
					message: w.message
				});
			}

			let compiled = doc.facts.finish(result.code);
			const extra: string[] = [];
			const reads: string[] = [...(result.dependencies ?? [])];
			const written: Record<string, string> = {};
			let dynamic = false;
			for (const ext of extensions_now) {
				if (!ext.finish) continue;
				const done = ext.finish(compiled, filename, result.metadata ?? {});
				compiled = done.code;
				extra.push(...done.lines);
				if (done.files) reads.push(...done.files);
				Object.assign(written, done.metadata);
				dynamic ||= done.dynamic;
			}
			compiled = with_metadata(
				compiled,
				result.metadata,
				{
					...result.metadata,
					...(outline ? { headings: doc.facts.headings } : {}),
					links: doc.facts.links
				},
				written
			);
			const island_code = transform_islands(compiled, filename);
			const base = island_code ?? compiled;
			const kept = (code: string): Kept =>
				reads.length ? { code, deps: reads, stamps: stamps_of(reads) } : { code };
			const keep = island_code == null && !result.warnings?.length;

			const lines: string[] = [];
			const src = source_line(filename);
			if (src) lines.push(src);
			lines.push(sections_line(path, kept_sections, sections));
			lines.push(`export const __ogygia_css = ${JSON.stringify(content_css_key(path))};`);
			lines.push(...extra);
			if (
				region_mode &&
				path.endsWith('.md') &&
				island_code == null &&
				!dynamic &&
				!inject_tabs &&
				!override_tags.length
			) {
				const emitted = try_region_emit(base, lines);
				if (emitted) {
					if (keep) {
						doc_cache.set(doc_key, kept(emitted.code));
						docs_store.set(doc_key, { html: emitted.html });
					}
					return { code: emitted.code, map: undefined, dependencies: reads };
				}
			}
			if (override_tags.length) lines.push(`import ${SLOT_TAG} from '@ogygia/content/slot';`);
			if (inject_tabs) lines.push(`import { TabGroup, Tab } from '@ogygia/content';`);
			const out = inject_module(base, lines);
			if (keep) doc_cache.set(doc_key, kept(out));
			return { code: out, map: undefined, dependencies: reads };
		}
	};

	register_island_scanner(
		(content, filename) => Promise.resolve(group.markup?.({ content, filename })),
		exts
	);

	return group;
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
		name: 'ogygia-markdown',
		async markup(input: { content: string; filename?: string }) {
			const m = PRESET_MARKER_RE.exec(input.content);
			if (!m) return default_group.markup?.(input);
			return group_for(m[1]!).markup?.({ ...input, content: input.content.slice(0, m.index) });
		}
	};
}
