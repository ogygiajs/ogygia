import type { PluginHighlightOptions } from 'mdsvex';
import type { HighlightConfig, HighlightOptions, HtmlHighlighter } from 'mdsvex/highlight';
import { fence_meta } from 'mdsvex/compile';
import { cache, flights, STALE } from '@ogygia/machine';
import { attr, html, trustedHtml } from '@ogygia/core/plugin/utils';
import { next_tag } from '@ogygia/core/internal/instruments';
import {
	fence_key,
	fence_cache_get,
	fence_cache_set,
	type HighlightedBlock
} from './fence-cache.ts';
import { OgygiaError, warn } from '../messages/build.ts';
import { app_identity, cache_identity } from './cache-identity.ts';
import { take_marks, type Marked } from './markers.ts';
import { SLOT_TAG } from './document.ts';
import { default_pipeline, run_meta, run_variants, type CodePipeline, type Fence } from './code.ts';
import type { CodeOptions, MarkdownOptions } from './index.ts';

const LEADING_LF = /^\n/;
const TRAILING_LF = /\n$/;
const BRACE_OPEN_G = /\{/g;
const BRACE_CLOSE_G = /\}/g;

/** How markdown fences, snippets and remotes are highlighted (mdsvex 1.x's twinkleplop, at build
 *  time only). */
export type MarkdownHighlightOptions = {
	/**
	 * Class on the wrapper around the highlighted HTML (default `'code-only'`).
	 * Pass `false` for the bare `<pre>`.
	 */
	wrapperClass?: string | false;
	/**
	 * mdsvex 1.x's own `highlight` options, passed through as mdsvex takes them: `languages` (more
	 * languages, or aliases, by fence name), `default_language`, `on_unknown_language`,
	 * `line_numbers`, `annotations` (mdsvex's default annotations when unset), `render`,
	 * `parse_meta` and `twoslash`. `twoslash: true` type-checks `ts`, `tsx` and `js` fences marked
	 * `twoslash` (install `@twinkleplop/twoslash`), `{ svelte: true }` svelte ones too (install
	 * `@twinkleplop/twoslash-svelte`), and a map of language to highlighter is mdsvex's own, passed
	 * straight through.
	 */
	highlight?: Omit<PluginHighlightOptions, 'twoslash'> & {
		twoslash?: PluginHighlightOptions['twoslash'] | HighlightOptions['twoslash'];
	};
};

export type ResolvedHighlight = {
	wrapperClass: string | false;
	highlight: NonNullable<MarkdownHighlightOptions['highlight']>;
};

type Context = Parameters<HighlightConfig['block']>[3];
type Overlays = NonNullable<NonNullable<HighlightOptions['render']>['overlays']>;
type HighlightedFence = ReturnType<HighlightConfig['block']>;

/** mdsvex's highlighter, and a fence rendered with a set of overlays its meta does not carry. */
export type MarkingHighlighter = HighlightConfig & {
	marked(
		code: string,
		lang: string,
		meta: string,
		ctx: Context,
		overlays: Overlays
	): HighlightedFence;
	/** Whether a `twoslash` fence in this language has a checker. */
	checks(lang: string): boolean;
};

const DEFAULT_WRAPPER = 'code-only';
const MAX_HIGHLIGHTERS = 4;

let active: ResolvedHighlight | null = null;

async function optional<T>(load: () => Promise<T>, name: string): Promise<T> {
	try {
		return await load();
	} catch (cause) {
		throw new OgygiaError('content_twoslash_missing', { name, reason: String(cause) });
	}
}

function on_first_use(build: () => HtmlHighlighter): HtmlHighlighter {
	let built: HtmlHighlighter | null = null;
	return (code, render) => (built ??= build())(code, render);
}

function is_map(
	twoslash: NonNullable<ResolvedHighlight['highlight']['twoslash']>
): twoslash is Record<string, HtmlHighlighter> {
	if (typeof twoslash !== 'object') return false;
	const values = Object.entries(twoslash);
	if (values.length > 0 && values.every(([, v]) => typeof v === 'function')) return true;
	if (values.length === 1 && values[0]![0] === 'svelte' && typeof values[0]![1] === 'boolean')
		return false;
	throw new OgygiaError('content_twoslash_invalid', {
		keys: values.map(([k, v]) => `${k}: ${typeof v}`).join(', ') || 'none'
	});
}

async function start_highlighter(cfg: ResolvedHighlight): Promise<MarkingHighlighter> {
	const hl = await import('mdsvex/highlight');
	const languages = await hl.load_default_languages();
	const { twoslash, render, parse_meta, ...rest } = cfg.highlight;
	let twoslash_map: HighlightOptions['twoslash'] = false;
	if (twoslash && is_map(twoslash)) twoslash_map = twoslash;
	else if (twoslash) {
		const ts = await optional(() => import('@twinkleplop/twoslash'), '@twinkleplop/twoslash');
		twoslash_map = {
			typescript: on_first_use(() => ts.create_highlighter({ lang: 'ts' })),
			javascript: on_first_use(() => ts.create_highlighter({ lang: 'js' })),
			tsx: on_first_use(() => ts.create_highlighter({ lang: 'tsx' }))
		};
		if (typeof twoslash === 'object' && twoslash.svelte) {
			const svelte = await optional(
				() => import('@twinkleplop/twoslash-svelte'),
				'@twinkleplop/twoslash-svelte'
			);
			twoslash_map.svelte = on_first_use(() => svelte.create_highlighter());
		}
	}
	const all: Readonly<Record<string, unknown>> = {
		...hl.default_aliases,
		...languages,
		...rest.languages
	};
	let marks: Overlays = [];
	const config = hl.create_highlight({
		...rest,
		languages: { ...languages, ...rest.languages },
		twoslash: twoslash_map,
		render: { ...render, attributes: { tabindex: 0, ...render?.attributes } },
		parse_meta: (raw, parsed) => {
			const own = parse_meta?.(raw, parsed) ?? parsed;
			return marks.length === 0 ? own : { ...own, overlays: [...(own.overlays ?? []), ...marks] };
		}
	});
	const checked = new Set(Object.keys(twoslash_map || {}).map((name) => language_of(all, name)));
	const fallback = rest.default_language ?? '';
	return {
		...config,
		// @why mdsvex's block() takes no render options and its parse_meta sees only the raw meta, so a fence's overlays reach parse_meta through `marks`, set and cleared around one synchronous block() (test: test/highlighters.test.ts › a fence's +++ / --- marks reach only its own block, and block() answers synchronously)
		marked(code, lang, meta, ctx, overlays) {
			marks = overlays;
			try {
				return config.block(code, lang, meta, ctx);
			} finally {
				marks = [];
			}
		},
		checks: (lang) => checked.has(language_of(all, lang || fallback))
	};
}

function language_of(all: Readonly<Record<string, unknown>>, name: string): string {
	let at = Object.hasOwn(all, name) ? name : name.toLowerCase();
	for (let v = all[at]; typeof v === 'string'; v = all[at]) at = v;
	return at;
}

type HighlighterAsk = { key: string; cfg: ResolvedHighlight };

type HighlighterStarts = {
	readonly get: (ask: HighlighterAsk) => Promise<MarkingHighlighter | typeof STALE>;
};

const highlighters: HighlighterStarts = flights.keyed<HighlighterAsk>()({
	name: 'code highlighter',
	key: ['key'],
	ignore: { cfg: 'every config with one key loads the same languages' },
	keep: 0,
	run: ({ cfg }) => start_highlighter(cfg)
});

const kept = cache<string, MarkingHighlighter>({
	name: 'code highlighters',
	max: MAX_HIGHLIGHTERS
});

export function normalize_highlight(options: MarkdownHighlightOptions = {}): ResolvedHighlight {
	refuse_options(options, 'markdown.', HIGHLIGHT_KEYS);
	return {
		wrapperClass: options.wrapperClass === undefined ? DEFAULT_WRAPPER : options.wrapperClass,
		highlight: options.highlight ?? {}
	};
}

const REMOVED: ReadonlyMap<string, string> = new Map([
	['themes', 'Colors come from a stylesheet: the ogygia theme, or your own `--twp-*` colors.'],
	[
		'defaultColor',
		'Colors come from a stylesheet: the ogygia theme, or your own `--twp-*` colors.'
	],
	['transformers', 'Use `highlight.annotations`, mdsvex’s annotation plugins.'],
	['remark', 'Use `parsePlugins`, mdsvex 1.x parse plugins.'],
	['rehype', 'Use `parsePlugins`, mdsvex 1.x parse plugins.'],
	[
		'layout',
		'Use `templates`, mdsvex 1.x templates, picked with `defaultTemplate` or `selectTemplate`.'
	],
	[
		'langs',
		'Every language mdsvex’s highlighter has is loaded; add one, or a name for one, with `highlight.languages`.'
	]
]);

const NOT_OFFERED: ReadonlySet<string> = new Set([
	'plugins',
	'sourcemap',
	'components',
	'directives',
	'component_mode',
	'frontmatter',
	'strict_directives',
	'footnotes',
	'import_images',
	'enhanced_images',
	'unwrap_images',
	'wrap_static',
	'rewrite',
	'links',
	'sources',
	'snippets',
	'filename',
	'read',
	'resolve',
	'smart_punctuation',
	'template'
]);

const MARKDOWN_OPTIONS: Readonly<Record<keyof MarkdownOptions, true>> = {
	headingIds: true,
	headings: true,
	overrides: true,
	containers: true,
	tabs: true,
	headingAnchors: true,
	codeIds: true,
	parsePlugins: true,
	templates: true,
	defaultTemplate: true,
	selectTemplate: true,
	math: true,
	code: true,
	extensions: true,
	region: true,
	wrapperClass: true,
	highlight: true
};
const CODE_OPTIONS: Readonly<Record<keyof CodeOptions, true>> = {
	meta: true,
	variants: true,
	cacheSalt: true
};
const HIGHLIGHT_OPTIONS: Readonly<Record<keyof MarkdownHighlightOptions, true>> = {
	wrapperClass: true,
	highlight: true
};

export const MARKDOWN_KEYS: ReadonlySet<string> = new Set(Object.keys(MARKDOWN_OPTIONS));
export const CODE_KEYS: ReadonlySet<string> = new Set(Object.keys(CODE_OPTIONS));
const HIGHLIGHT_KEYS: ReadonlySet<string> = new Set(Object.keys(HIGHLIGHT_OPTIONS));

const SNAKE_G = /_([a-z])/g;
const CAMEL_G = /[A-Z]/g;

/** Refuse a key `offered` does not hold: one mdsvex 0.x, remark, rehype, Shiki or an earlier ogygia
 *  took, a snake_case spelling, an mdsvex 1.x option not offered, or any other, so a config that sets
 *  one fails loudly, not silently. */
export function refuse_options(
	options: object | null | undefined,
	where: string,
	offered: ReadonlySet<string>
): void {
	if (!options) return;
	for (const key of Object.keys(options)) {
		if (offered.has(key)) continue;
		const option = `${where}${key}`;
		const instead = REMOVED.get(key);
		if (instead !== undefined)
			throw new OgygiaError('content_highlight_option_removed', { option, instead });
		const camel = key.replace(SNAKE_G, (_, c: string) => c.toUpperCase());
		if (offered.has(camel))
			throw new OgygiaError('content_markdown_option_unknown', {
				option,
				instead: `Write \`${camel}\`: the options are camelCase.`
			});
		if (NOT_OFFERED.has(key.replace(CAMEL_G, (c) => `_${c.toLowerCase()}`)))
			throw new OgygiaError('content_markdown_option_not_offered', { option });
		throw new OgygiaError('content_markdown_option_unknown', {
			option,
			instead: `The options are ${[...offered].map((k) => `\`${k}\``).join(', ')}.`
		});
	}
}

export function configure_highlight(options: MarkdownHighlightOptions = {}): ResolvedHighlight {
	active = normalize_highlight(options);
	return active;
}

export function get_highlight_config(): ResolvedHighlight | null {
	return active;
}

const identity = new WeakMap<ResolvedHighlight, string>();

/** What tells one highlighter config's output from another's. */
export function highlight_key(cfg: ResolvedHighlight): string {
	let key = identity.get(cfg);
	if (key === undefined) {
		key = `mdsvex|${cache_identity(cfg.highlight)}`;
		identity.set(cfg, key);
	}
	return key;
}

/** The highlighter for a config, started once per config key. */
export async function get_highlighter(cfg: ResolvedHighlight): Promise<MarkingHighlighter> {
	const key = highlight_key(cfg);
	const have = kept.get(key);
	if (have !== undefined) return have;
	const h = await highlighters.get({ key, cfg });
	if (h === STALE) return get_highlighter(cfg);
	if (kept.peek(key) === undefined) kept.set(key, h);
	return h;
}

/** The config fingerprint that addresses a fence in the cache: everything that shapes output
 *  except the fence itself. `cacheSalt` covers what none of these hold. */
export function fence_config_key(
	cfg: ResolvedHighlight,
	pipe: CodePipeline,
	cache_salt = '',
	installed: string = app_identity()
): string[] {
	return [
		cache_salt,
		highlight_key(cfg),
		String(cfg.wrapperClass),
		installed,
		cache_identity(pipe.meta),
		pipe.variants
			.map((g) => `${g.pref.name}:${g.cache_key ?? ''}:${cache_identity(g.generate)}`)
			.join(',')
	];
}

/** `html` inside a `<div class="wrapperClass">`, or as it is for `false`. */
export function wrap_html(html: string, wrapperClass: string | false): string {
	if (!wrapperClass) return html;
	return `<div class="${wrapperClass}">${html}</div>`;
}

function escape_braces(markup: string): string {
	return markup.replace(BRACE_OPEN_G, '&#123;').replace(BRACE_CLOSE_G, '&#125;');
}

/** A block as one HTML string. */
export function block_html(b: HighlightedBlock): string {
	const pre = b.attributes === null ? b.body : `<pre${b.attributes}>${b.body}</pre>`;
	return `${b.before}${pre}${b.after}`;
}

// @why a scrollable <pre> needs a tab stop to scroll by keyboard, and Svelte warns on one (test: test/markdown.test.ts › a code block keeps its tab stop and the page compiles with no warning about it)
export const TAB_STOP_OK = '<!-- svelte-ignore a11y_no_noninteractive_tabindex -->';

const PRE_G = /<pre[\s>]/g;

export function svelte_blocks(h: HighlightConfig): HighlightConfig {
	return {
		...h,
		block(code, lang, meta, ctx) {
			const b = h.block(code, lang, meta, ctx);
			if (b === null) return null;
			if (b.attributes !== null) return { ...b, before: `${b.before}${TAB_STOP_OK}` };
			return { ...b, body: b.body.replace(PRE_G, (pre) => `${TAB_STOP_OK}${pre}`) };
		}
	};
}

const PRE_OPEN_G = /<pre(?=[\s>])/g;
const PRE_CLOSE_G = /<\/pre>/g;

/** Each block's `<pre>` rendered through the element-override slot. */
export function slotted_pre(h: HighlightConfig): HighlightConfig {
	return {
		...h,
		block(code, lang, meta, ctx) {
			const b = h.block(code, lang, meta, ctx);
			if (b === null) return null;
			if (b.attributes === null) {
				const body = b.body
					.replace(PRE_OPEN_G, `<${SLOT_TAG} tag="pre"`)
					.replace(PRE_CLOSE_G, `</${SLOT_TAG}>`);
				return { ...b, body };
			}
			const body = `<${SLOT_TAG} tag="pre"${b.attributes}>${b.body}</${SLOT_TAG}>`;
			return { ...b, attributes: null, body };
		}
	};
}

function wrap(b: HighlightedBlock, wrapper: string | false): HighlightedBlock {
	if (!wrapper) return b;
	return { ...b, before: `<div class="${wrapper}">${b.before}`, after: `${b.after}</div>` };
}

function untitled(raw: string): string {
	return fence_meta(`x ${raw}`)
		.parts.filter((p) => !(p.startsWith('[') || p.startsWith('title=')))
		.join(' ');
}

const UNMARKED_PARTS: ReadonlySet<string> = new Set(['twoslash', 'eval', ':no-line-numbers']);
const TITLE_PART_RE = /^(?:\[|title=|caption=|src=)/;

function meta_markers(cfg: ResolvedHighlight, meta: string): string[] {
	const read = fence_meta(`x ${meta}`);
	const props = new Set(read.props.map(([k]) => k));
	const found = read.parts.filter(
		(p) => !UNMARKED_PARTS.has(p) && !TITLE_PART_RE.test(p) && !props.has(p.split('=')[0]!)
	);
	if (cfg.highlight.line_numbers && !read.parts.includes(':no-line-numbers'))
		found.push('line numbers');
	return found;
}

function block_of(
	inner: MarkingHighlighter,
	marked: Marked,
	lang: string,
	meta: string,
	ctx: Context
): HighlightedBlock | null {
	const b = inner.marked(marked.source, lang, meta, ctx, marked.overlays);
	if (b === null) return null;
	if (b.attributes === null) return { ...b, body: with_tab_stops(b.body) };
	return next_tag(`<pre ${b.attributes}>`, 'pre', 0)?.attr('tabindex') === undefined
		? { ...b, attributes: `${b.attributes} tabindex="0"` }
		: b;
}

function with_tab_stops(body: string): string {
	const parts: string[] = [];
	let at = 0;
	for (let t = next_tag(body, 'pre', 0); t !== null; t = next_tag(body, 'pre', t.next)) {
		if (t.attr('tabindex') !== undefined) continue;
		const close = body.charCodeAt(t.end - 2) === SLASH ? t.end - 2 : t.end - 1;
		parts.push(body.slice(at, close), ' tabindex="0"');
		at = close;
	}
	if (!parts.length) return body;
	parts.push(body.slice(at));
	return parts.join('');
}

const SLASH = 47;

function one_variant(
	inner: MarkingHighlighter,
	cfg: ResolvedHighlight,
	fence: Fence,
	ctx: Context
): HighlightedBlock | null {
	const marked = take_marks({
		...fence,
		source: fence.source.replace(LEADING_LF, '').replace(TRAILING_LF, '')
	});
	const meta = typeof fence.meta.file === 'string' ? untitled(fence.raw_meta) : fence.raw_meta;
	const parts = fence_meta(`x ${meta}`).parts;
	if (!parts.includes('twoslash')) return block_of(inner, marked, fence.lang, meta, ctx);
	const plain_meta = parts.filter((p) => p !== 'twoslash').join(' ');
	if (!inner.checks(fence.lang)) {
		ctx.warn(
			'meta_prop_ignored',
			cfg.highlight.twoslash
				? `markdown.highlight.twoslash has no checker for ${fence.lang || 'a fence with no language'}, so this twoslash fence renders plain`
				: `markdown.highlight.twoslash is off, so this twoslash ${fence.lang} fence renders plain`
		);
		return block_of(inner, marked, fence.lang, plain_meta, ctx);
	}
	const markers = meta_markers(cfg, meta);
	if (marked.overlays.length) markers.push('+++ / --- marks');
	let plain: HighlightedBlock | null = null;
	if (!markers.length && cfg.highlight.annotations !== false && marked.source.includes('[!')) {
		plain = block_of(inner, marked, fence.lang, plain_meta, ctx);
		if (plain !== null && plain.code !== marked.source) markers.push('[!…] annotations');
	}
	if (!markers.length) return block_of(inner, marked, fence.lang, meta, ctx);
	ctx.warn(
		'meta_prop_ignored',
		`a twoslash ${fence.lang} fence cannot show ${markers.join(', ')}, so its twoslash is ignored`
	);
	return plain ?? block_of(inner, marked, fence.lang, plain_meta, ctx);
}

function render_fence(
	inner: MarkingHighlighter,
	cfg: ResolvedHighlight,
	pipe: CodePipeline,
	code: string,
	lang: string,
	raw_meta: string,
	id: string | null,
	ctx: Context
): HighlightedBlock | null {
	const fence = run_meta(pipe.meta, { lang, raw_meta, meta: {}, source: code });
	const file = typeof fence.meta.file === 'string' ? fence.meta.file : null;
	const claimed = pipe.variants.length ? run_variants(pipe.variants, fence) : null;
	if (!claimed || claimed.variants.length < 2) {
		const b = one_variant(inner, cfg, fence, ctx);
		if (b === null || b.attributes === null) return b === null ? null : wrap(b, cfg.wrapperClass);
		const own = escape_braces(
			`${String(attr('data-lang', lang || null))}${String(attr('id', id))}${String(attr('data-file', file))}`
		);
		return wrap({ ...b, attributes: `${own}${b.attributes}` }, cfg.wrapperClass);
	}
	const pref = claimed.by.pref;
	const panels = claimed.variants
		.map((v) => {
			const b = one_variant(inner, cfg, v.fence, ctx);
			const body =
				b === null
					? html`<pre><code>${v.fence.source}</code></pre>`
					: trustedHtml(block_html(b), "mdsvex's own markup");
			return String(html`<div class="og-variant" data-pref-value="${v.value}">${body}</div>`);
		})
		.join('');
	const controls = claimed.variants
		.map((v) =>
			String(
				html`<button type="button" class="og-variant-btn" data-pref="${pref.name}" data-pref-set="${v.value}"${attr('data-default', v.value === pref.default)}>${v.label}</button>`
			)
		)
		.join('');
	const open = String(
		html`<div${attr('id', id)} class="og-code" data-pref="${pref.name}"${attr('data-file', file)}>`
	);
	const body = escape_braces(
		`${open}<div class="og-code-controls" role="tablist">${controls}</div>${panels}</div>`
	);
	return wrap(
		{
			before: '',
			attributes: null,
			body,
			after: '',
			props: '',
			code: fence.source,
			code_template: null,
			live: null,
			dropped: null
		},
		cfg.wrapperClass
	);
}

/**
 * The highlighter one markdown compile hands mdsvex: mdsvex's own, through ogygia's fence pipeline
 * and chrome, with each fence kept in the content-addressed fence cache. `id_of` gives a fence's
 * code id (the document's parse plugin made them), or null.
 */
export function fence_highlighter(
	inner: MarkingHighlighter,
	cfg: ResolvedHighlight,
	pipe: CodePipeline,
	config_key: ReadonlyArray<string>,
	id_of: (code: string) => string | null
): HighlightConfig {
	return {
		block(code, lang, meta, ctx) {
			const id = id_of(code);
			const key = fence_key([...config_key, lang, meta, code, id ?? '']);
			const cached = fence_cache_get(key);
			if (cached !== null) return cached;
			let warned = false;
			const watched: Context = {
				filename: ctx.filename,
				open: ctx.open,
				unknown_language: (name) => {
					warned = true;
					ctx.unknown_language(name);
				},
				warn: (code, message) => {
					warned = true;
					ctx.warn(code, message);
				}
			};
			const b = render_fence(inner, cfg, pipe, code, lang, meta, id, watched);
			if (b !== null && !warned) fence_cache_set(key, b);
			return b;
		},
		inline: (code, lang, ctx) => inner.inline(code, lang, ctx)
	};
}

function snippet_context(): Context {
	return {
		filename: undefined,
		unknown_language: (name) =>
			warn('content_markdown_warning', {
				file: 'highlight()',
				line: 1,
				column: 0,
				code: 'unknown_language',
				message: `no highlighter for the language ${name}, its code renders plain`
			}),
		warn: (code, message) =>
			warn('content_markdown_warning', { file: 'highlight()', line: 1, column: 0, code, message })
	};
}

/** One fence (or snippet) as HTML, through the same path a markdown fence takes.
 *  @heisenbench n log n in code */
export async function render_code(
	cfg: ResolvedHighlight,
	pipe: CodePipeline,
	config_key: ReadonlyArray<string>,
	code: string,
	lang: string,
	meta = ''
): Promise<string> {
	await Promise.all(pipe.variants.map((g) => g.ready?.() ?? Promise.resolve()));
	const h = fence_highlighter(await get_highlighter(cfg), cfg, pipe, config_key, () => null);
	let b: HighlightedBlock | null;
	try {
		b = h.block(code, lang, meta, snippet_context());
	} catch (e) {
		throw new OgygiaError('content_markdown_compile_failed', {
			file: 'highlight()',
			line: 1,
			column: 0,
			message: e instanceof Error ? e.message : String(e)
		});
	}
	return b === null ? '' : block_html(b);
}

/**
 * Highlight a code string. Uses the config from the last `markdown` call, or pass options
 * explicitly. `rawMeta` is the fence's infostring after the language: mdsvex's meta conventions
 * apply (`{1,3-4}` line highlights, `/word/` highlights, `showLineNumbers`, a title).
 * @heisenbench linear in code
 */
export async function highlight(
	code: string,
	lang: string = 'typescript',
	options?: MarkdownHighlightOptions,
	rawMeta?: string
): Promise<string> {
	const cfg = options ? normalize_highlight(options) : active;
	if (!cfg) throw new OgygiaError('content_highlight_unconfigured');
	const pipe = default_pipeline();
	return render_code(cfg, pipe, fence_config_key(cfg, pipe), code, lang, rawMeta ?? '');
}
