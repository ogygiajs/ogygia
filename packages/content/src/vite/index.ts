/**
 * `content()` — content collections, markdown and the content macros, listed beside `ogygia()` in
 * vite.config `plugins` (`content({ markdown, presets })`). The svelte config takes the value-free
 * halves from here too:
 *
 * ```js
 * // svelte.config.js
 * import { preprocess, extensions } from '@ogygia/content/vite';
 * export default { extensions: extensions(), preprocess: [...preprocess(), vitePreprocess()] };
 * ```
 *
 * The plugin brings `import.meta.og.code` / `.md` (a snippet baked through the app's own fence
 * pipeline), `import.meta.og.loader.*` (a static content source) and `import.meta.og.regions` (a block
 * registry), registers markdown as a markup source (its islands and its modules' own CSS reach the
 * build), and the dev HMR that reloads catalogs when a content file changes.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PreprocessorGroup } from 'svelte/compiler';
import type { Plugin as VitePlugin } from 'vite';
import { definePlugin, type MacroContext, type OgygiaPlugin } from '@ogygia/compiler/vite';
import { find_og_calls } from '@ogygia/compiler';
import { bridge } from '../bridge.ts';
import { ogygiaPresetPreprocess, type MarkdownOptions } from '../markdown/index.ts';
import { hold_markdown_extensions } from '../markdown/extensions.ts';
import { MARKDOWN_GROUP_NAME } from '../markdown/preprocess.ts';
import { snippet_macros } from '../macros/snippets.ts';
import { rewrite_loaders } from '../macros/loaders.ts';
import { rewrite_regions } from '../macros/regions.ts';
import { materialize } from '../macros/git.ts';
import { content_hmr, type ContentHmrOptions } from './hmr.ts';
import { content_leaks } from './leaks.ts';
import { content_folder_roots } from './folder-roots.ts';
import { text_ranges } from '../markdown/text-ranges.ts';
import { OgygiaError, warn } from '../messages/build.ts';
import { say, type Say } from '@ogygia/machine';

export { invalidateModuleTree } from './hmr.ts';
export type { ContentHmrOptions };

// ── regexes
const LIB_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const CONTENT_CALL_RE = /\bcontent\s*\(/;
const SERVER_MODULE_EXT_RE = /\.(server|remote)\.(ts|js|mjs)$/;
const SERVER_DIR_RE = /\/(src\/lib\/server|server)\//;
const OG_PRESET_QUERY_RE = /[?&]og_preset=([\w-]+)/;
const IDENT_NAME_RE = /^[\w-]+$/;
const JS_MODULE_RE = /\.(ts|js|mjs)$/;

function calls_in_component(code: string, m: MacroContext, name: string): boolean {
	if (m.id.includes('/node_modules/') || !m.markupExts.some((ext) => m.id.endsWith(ext)))
		return false;
	return (m.regions(code) ?? []).some((r) =>
		find_og_calls(r.code, 'import.meta.og.').some(
			(c) => c.method === name || c.method.startsWith(`${name}.`)
		)
	);
}

const DEFAULT_EXTENSIONS = ['.svx', '.md'];
const SVELTE_CONFIG_PLUGIN = 'vite-plugin-svelte:config';

/**
 * A named content preset — a partial content config referenced by a literal `preset: 'name'` on a
 * loader macro (`import.meta.og.loader.folder('../docs', { preset: 'name' })`). The referencing
 * collection's files compile as their own module VARIANTS (`?og_preset=name`), so the same file used
 * by another collection under another preset renders independently — never a conflict.
 */
export interface ContentPreset {
	/** Markdown options merged over `markdown` (per setting key — depth-2 replace). */
	markdown?: MarkdownOptions;
}

export interface ContentOptions extends ContentHmrOptions {
	/** The markdown pipeline (mdsvex 1.x: languages, parse plugins, heading ids…): the defaults for
	 *  every markdown file. Setting it turns markdown on (`extensions()` adds its extensions). */
	markdown?: MarkdownOptions;
	/** Named variants a loader macro opts a whole collection into (`{ preset: 'name' }`). Requires
	 *  `markdown` (the defaults every preset merges over; an empty `markdown: {}` is fine). */
	presets?: Record<string, ContentPreset>;
}

export function content(options: ContentOptions = {}): [OgygiaPlugin, ...VitePlugin[]] {
	const { markdown, presets, ...hmr } = options;
	if (presets) validate_presets(presets, !!markdown);
	// The svelte config's `preprocess()` / `extensions()` read this; vite.config evaluates the plugin
	// list before `sveltekit()` loads the svelte config, so it is set by then. A svelte config loaded
	// earlier read none: refuse (test: content-config-order.test.ts).
	if (markdown && bridge.markdownOrder === 'read_unset')
		throw new OgygiaError('content_config_read_first');
	bridge.markdownOrder = 'set';
	bridge.markdownConfig = (markdown as Record<string, unknown> | undefined) ?? null;
	bridge.contentPresets = (presets as ContentBridgePresets | undefined) ?? null;
	const exts = markdown_extensions();

	let root = '';
	let routes_dir = '';
	const plugin = definePlugin({
		name: '@ogygia/content',
		build(b) {
			root = b.root;
			bridge.root = b.root;
			routes_dir = b.routesDir;
			b.files({ root: path.dirname(LIB_DIR), dirs: [path.join(LIB_DIR, 'site', 'components')] });
			// each content() call is owned by the run of the module that makes it (dev: core marks it)
			b.definers('@ogygia/content', ['content']);
			for (const { name, handler } of snippet_macros(
				() => bridge.markdownConfig as MarkdownOptions | null
			))
				b.macro(name, handler);
			b.macro('loader', (code, m) => {
				if (!JS_MODULE_RE.test(m.id)) {
					if (calls_in_component(code, m, 'loader'))
						warn('content_loader_in_component', { file: m.rel });
					return code;
				}
				// `git` first materializes a shallow checkout into the app's content cache (sync,
				// idempotent, lock-gated) and points the glob at it, before Vite's glob plugin scans it.
				const { code: rewritten, specs } = rewrite_loaders(code, m.id);
				for (const spec of specs) materialize(spec, { root: m.root });
				return rewritten;
			});
			b.macro('regions', (code, m) => {
				if (JS_MODULE_RE.test(m.id)) return rewrite_regions(code, m.id);
				if (calls_in_component(code, m, 'regions'))
					warn('content_regions_in_component', { file: m.rel });
				return code;
			});
			if (markdown) {
				const islands = b.markup({
					extensions: exts,
					text: text_ranges,
					scan: (ctx) => bridge.scan?.(ctx),
					modules: bridge.contentModules
				});
				bridge.transform = islands.transform;
			}
		}
	});
	return [
		plugin,
		content_folder_roots(),
		content_hmr(hmr),
		content_checks(() => root, exts),
		content_leaks(() => routes_dir)
	];
}

type ContentBridgePresets = NonNullable<typeof bridge.contentPresets>;

/**
 * The pre-transform: tag a content-preset module variant (`?og_preset=name`) for the preprocessor,
 * and nudge when a collection is defined outside a server-only module.
 */
function content_checks(get_root: () => string, exts: readonly string[]): VitePlugin {
	const warned = say();
	return {
		name: 'ogygia:content-checks',
		enforce: 'pre',
		configResolved(config) {
			hold_markdown_extensions(config.plugins);
			check_preprocess_order(config.plugins);
		},
		transform(code, id) {
			// vite-plugin-svelte strips the query from the `filename` its preprocessors see, so the id
			// can't carry the preset that far — this pre-transform (which DOES see the full id) tags the
			// raw markdown with a one-line end-of-file marker; the preprocessor reads it, strips it, and
			// compiles with the preset's merged config. At the END so frontmatter stays on line one.
			const q = id.indexOf('?');
			if (bridge.contentPresets && q !== -1 && id.includes('og_preset=')) {
				const m = OG_PRESET_QUERY_RE.exec(id);
				const file = id.slice(0, q);
				if (m && exts.some((e) => file.endsWith(e))) {
					if (!bridge.contentPresets[m[1]])
						throw new OgygiaError('content_preset_unknown_query', {
							id,
							preset: m[1],
							configured: Object.keys(bridge.contentPresets).join(', ')
						});
					return { code: `${code}\n<!--og_preset:${m[1]}-->`, map: null };
				}
			}
			warn_placement(get_root(), q === -1 ? id : id.slice(0, q), code, warned);
			return null;
		}
	};
}

type PreprocessGroup = { name?: string; script?: unknown; style?: unknown } | null | undefined;

// @why Svelte runs each preprocessor group's markup, script and style before the next group starts, so a script or style step listed before markdown's reads its code fences as code (test: test/content-preprocess-order.test.ts › vitePreprocess listed before the markdown preprocessor stops the build with a code that says to list it after)
function check_preprocess_order(plugins: readonly { name?: string; api?: unknown }[]): void {
	const api = plugins.find((p) => p.name === SVELTE_CONFIG_PLUGIN)?.api as
		| { options?: { preprocess?: PreprocessGroup | PreprocessGroup[] } }
		| undefined;
	const groups = [api?.options?.preprocess ?? []].flat();
	const markdown = groups.findIndex((g) => g?.name === MARKDOWN_GROUP_NAME);
	for (const g of groups.slice(0, Math.max(markdown, 0)))
		if (g && (g.script !== undefined || g.style !== undefined))
			throw new OgygiaError('content_preprocess_order', { group: g.name ?? 'a preprocessor' });
}

/**
 * Nudge (never error): a `content()` collection defined OUTSIDE a server-only module. Kit's own guard
 * makes `.server.ts` / `src/lib/server/` / `.remote.ts` mechanically un-importable from client code —
 * anywhere else, one innocent import from an island or route component can drag the whole corpus
 * (megabytes of compiled markdown) into a client bundle, silently. Warn once per file.
 */
function warn_placement(root: string, file: string, code: string, warned: Say): void {
	if (!root || !JS_MODULE_RE.test(file)) return;
	// app source only — never library code
	if (!file.startsWith(`${path.join(root, 'src')}${path.sep}`)) return;
	const defines_collection = code.includes('@ogygia/content') && CONTENT_CALL_RE.test(code);
	if (!defines_collection && !code.includes('import.meta.og.loader.')) return;
	if (SERVER_MODULE_EXT_RE.test(file) || SERVER_DIR_RE.test(file.slice(root.length))) return;
	warned.once(file, () =>
		warn('content_collection_not_server_only', { file: path.relative(root, file) })
	);
}

/**
 * Config-time content-preset validation — closed vocabulary (only `markdown`), non-empty, identifier
 * names, and `markdown` required (the defaults are the base every preset merges over).
 */
function validate_presets(presets: Record<string, unknown>, has_markdown: boolean): void {
	if (!has_markdown) throw new OgygiaError('content_presets_need_markdown');
	for (const [name, bag] of Object.entries(presets)) {
		if (!IDENT_NAME_RE.test(name)) throw new OgygiaError('content_preset_name_invalid', { name });
		if (!bag || typeof bag !== 'object' || Object.keys(bag).length === 0)
			throw new OgygiaError('content_preset_empty', { name });
		for (const k of Object.keys(bag))
			if (k !== 'markdown') throw new OgygiaError('content_preset_unknown_key', { name, key: k });
	}
}

function markdown_extensions(): string[] {
	const cfg = bridge.markdownConfig as MarkdownOptions | null;
	return cfg?.extensions ? [...cfg.extensions] : DEFAULT_EXTENSIONS;
}

/**
 * The svelte config's markdown preprocessor. Spread into `preprocess`:
 * `preprocess: [...preprocess(), vitePreprocess()]`. The markdown preprocessor when
 * `content({ markdown })` is set, otherwise nothing. mdsvex loads lazily on first use.
 */
// NOTE(deferred-types, 2026-09-01): a preprocessor that rewrote `render:'deferred'` imports to
// type the reserved `ogygiaFallback` snippet was built and REVERTED — svelte-check/language-tools
// type the ORIGINAL source and ignore script preprocessors' output for diagnostics (probe-proven),
// so no preprocessor can augment call-site types. Server islands hand-declare the prop instead.
export function preprocess(): PreprocessorGroup[] {
	return markdown_read() ? [ogygiaPresetPreprocess()] : [];
}

/** The markdown settings as the svelte config reads them; a read before any `content()` is noted. */
function markdown_read(): Record<string, unknown> | null {
	if (bridge.markdownOrder === 'unset') bridge.markdownOrder = 'read_unset';
	return bridge.markdownConfig;
}

/** The svelte config's full `extensions` list: `.svelte`, plus markdown's when `content({ markdown })`
 *  is set. Pass it straight through: `extensions: extensions()`. */
export function extensions(): string[] {
	return markdown_read() ? ['.svelte', ...markdown_extensions()] : ['.svelte'];
}
