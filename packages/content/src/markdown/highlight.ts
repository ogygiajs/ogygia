import type { PluginHighlightOptions } from 'mdsvex';
import type { HighlightConfig, HighlightOptions, HtmlHighlighter } from 'mdsvex/highlight';
import { fence_meta } from 'mdsvex/compile';
import { flights, STALE } from '@ogygia/machine';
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
import { take_marks } from './markers.ts';
import { SLOT_TAG } from './document.ts';
import { default_pipeline, run_meta, run_variants, type CodePipeline, type Fence } from './code.ts';
import { HIGHLIGHT_KEYS, HIGHLIGHT_SETTING_KEYS, mdsvex_names, refuse_options } from './options.ts';

const LEADING_LF = /^\n/;
const TRAILING_LF = /\n$/;
const BRACE_OPEN_G = /\{/g;
const BRACE_CLOSE_G = /\}/g;

type Twoslash = PluginHighlightOptions['twoslash'] | HighlightOptions['twoslash'];
type Camel<S extends string> = S extends `${infer A}_${infer B}`
	? `${A}${Capitalize<Camel<B>>}`
	: S;
type MdsvexHighlight = Omit<PluginHighlightOptions, 'twoslash'> & { twoslash?: Twoslash };

/** mdsvex 1.x's `highlight` options, each under its camelCase name. */
export type HighlightSettings = {
	[K in keyof MdsvexHighlight as Camel<K & string>]?: MdsvexHighlight[K];
};

/** How markdown fences, snippets and remotes are highlighted (mdsvex 1.x's twinkleplop, at build
 *  time only). */
export type MarkdownHighlightOptions = {
	/**
	 * Class on the wrapper around the highlighted HTML (default `'code-only'`).
	 * Pass `false` for the bare `<pre>`.
	 */
	wrapperClass?: string | false;
	/**
	 * mdsvex 1.x's own `highlight` options, in camelCase, handed to mdsvex under its names:
	 * `languages` (more languages, or aliases, by fence name), `defaultLanguage`,
	 * `onUnknownLanguage`, `lineNumbers`, `annotations` (mdsvex's default annotations when unset),
	 * `render`, `parseMeta` and `twoslash`. `twoslash: true` type-checks `ts`, `tsx` and `js` fences
	 * marked `twoslash` (install `@twinkleplop/twoslash`), `{ svelte: true }` svelte ones too
	 * (install `@twinkleplop/twoslash-svelte`), and a map of language to highlighter is mdsvex's
	 * own, passed straight through.
	 */
	highlight?: HighlightSettings;
};

export type ResolvedHighlight = {
	wrapperClass: string | false;
	highlight: MdsvexHighlight;
};

type Context = Parameters<HighlightConfig['block']>[3];
type Overlays = NonNullable<NonNullable<HighlightOptions['render']>['overlays']>;
type HighlightedFence = ReturnType<HighlightConfig['block']>;

type ParseMeta = NonNullable<HighlightOptions['parse_meta']>;

class MarkingHighlighter implements HighlightConfig {
	#marks: Overlays = [];
	readonly #config: HighlightConfig;
	readonly #all: Readonly<Record<string, unknown>>;
	readonly #checked: ReadonlySet<string>;
	readonly #fallback: string;

	constructor(
		create: (options: HighlightOptions) => HighlightConfig,
		options: HighlightOptions,
		all: Readonly<Record<string, unknown>>
	) {
		const own = options.parse_meta;
		this.#config = create({
			...options,
			parse_meta: (raw, parsed) => this.#with_marks(own, raw, parsed)
		});
		this.#all = all;
		this.#checked = new Set(Object.keys(options.twoslash || {}).map((n) => language_of(all, n)));
		this.#fallback = options.default_language ?? '';
	}

	#with_marks(
		own: ParseMeta | undefined,
		raw: Parameters<ParseMeta>[0],
		parsed: Parameters<ParseMeta>[1]
	): ReturnType<ParseMeta> {
		const read = own?.(raw, parsed) ?? parsed;
		return this.#marks.length === 0
			? read
			: { ...read, overlays: [...(read.overlays ?? []), ...this.#marks] };
	}

	block(code: string, lang: string, meta: string, ctx: Context): HighlightedFence {
		return this.#config.block(code, lang, meta, ctx);
	}

	inline(...args: Parameters<HighlightConfig['inline']>): ReturnType<HighlightConfig['inline']> {
		return this.#config.inline(...args);
	}

	// @why mdsvex's block() takes no render options and its parse_meta sees only the raw meta, so a fence's overlays reach parse_meta through `#marks`, set and cleared around one synchronous block() (test: test/highlighters.test.ts › a fence's +++ / --- marks reach only its own block, and block() answers synchronously)
	marked(
		code: string,
		lang: string,
		meta: string,
		ctx: Context,
		overlays: Overlays
	): HighlightedFence {
		this.#marks = overlays;
		try {
			return this.#config.block(code, lang, meta, ctx);
		} finally {
			this.#marks = [];
		}
	}

	checks(lang: string): boolean {
		return this.#checked.has(language_of(this.#all, lang || this.#fallback));
	}
}

const DEFAULT_WRAPPER = 'code-only';
const MAX_HIGHLIGHTERS = 4;

let active: ResolvedHighlight | null = null;

/** The error at the end of `error`'s `cause` chain: what a loader that wraps errors first threw. */
function first_cause(error: unknown): unknown {
	let at = error;
	for (let n = 0; at instanceof Error && at.cause !== undefined && n < 16; n++) at = at.cause;
	return at;
}

/** Whether `cause` says the package `name` itself is not installed (not a package it imports). */
function not_installed(cause: unknown, name: string): boolean {
	return (
		cause instanceof Error &&
		'code' in cause &&
		cause.code === 'ERR_MODULE_NOT_FOUND' &&
		cause.message.includes(`'${name}'`)
	);
}

async function optional<T>(load: () => Promise<T>, name: string): Promise<T> {
	try {
		return await load();
	} catch (thrown) {
		const cause = first_cause(thrown);
		const reason = String(cause);
		if (not_installed(cause, name))
			throw new OgygiaError('content_twoslash_missing', { name, reason });
		throw new OgygiaError('content_twoslash_load_failed', { name, reason });
	}
}

/** A highlighter built at its first fence. */
export function on_first_use(build: () => HtmlHighlighter): HtmlHighlighter {
	let built: HtmlHighlighter | null = null;
	return (code, render) => (built ??= build())(code, render);
}

type TwoslashSetting = NonNullable<MdsvexHighlight['twoslash']>;

/** Refuses a `twoslash` object that is neither mdsvex's map of language to highlighter nor
 *  `{ svelte }`.
 *  @heisenbench linear in twoslash */
export function check_twoslash(twoslash: TwoslashSetting): void {
	if (typeof twoslash !== 'object') return;
	const values = Object.entries(twoslash);
	if (values.every(([, v]) => typeof v === 'function')) return;
	if (values.length === 1 && values[0]![0] === 'svelte' && typeof values[0]![1] === 'boolean')
		return;
	throw new OgygiaError('content_twoslash_invalid', {
		keys: values.map(([k, v]) => `${k}: ${typeof v}`).join(', ')
	});
}

/** Whether a `twoslash` setting `check_twoslash` let through is mdsvex's map of language to
 *  highlighter. */
export function is_map(twoslash: TwoslashSetting): twoslash is Record<string, HtmlHighlighter> {
	return typeof twoslash === 'object' && typeof twoslash.svelte !== 'boolean';
}

async function start_highlighter(cfg: ResolvedHighlight): Promise<MarkingHighlighter> {
	const hl = await import('mdsvex/highlight');
	const languages = await hl.load_default_languages();
	const { twoslash, ...rest } = cfg.highlight;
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
	return new MarkingHighlighter(
		hl.create_highlight,
		{ ...rest, languages: { ...languages, ...rest.languages }, twoslash: twoslash_map },
		all
	);
}

/** The language a fence name ends at, through its aliases.
 *  @heisenbench linear in all */
export function language_of(all: Readonly<Record<string, unknown>>, name: string): string {
	let at = Object.hasOwn(all, name) ? name : name.toLowerCase();
	for (let v = all[at]; typeof v === 'string'; v = all[at]) at = v;
	return at;
}

type HighlighterAsk = { key: string; cfg: ResolvedHighlight };

type HighlighterStarts = {
	readonly get: (ask: HighlighterAsk) => Promise<MarkingHighlighter | typeof STALE>;
};

const highlighters: HighlighterStarts = flights.keyed<HighlighterAsk>()({
	name: 'code highlighters',
	key: ['key'],
	ignore: { cfg: 'every config with one key loads the same languages' },
	max: MAX_HIGHLIGHTERS,
	run: ({ cfg }) => start_highlighter(cfg)
});

export function normalize_highlight(
	options: MarkdownHighlightOptions = {},
	where = 'markdown.'
): ResolvedHighlight {
	refuse_options(options, where, HIGHLIGHT_KEYS);
	refuse_options(options.highlight, `${where}highlight.`, HIGHLIGHT_SETTING_KEYS);
	const settings: HighlightSettings = options.highlight ?? {};
	if (settings.twoslash) check_twoslash(settings.twoslash);
	return {
		wrapperClass: options.wrapperClass === undefined ? DEFAULT_WRAPPER : options.wrapperClass,
		highlight: mdsvex_names(settings)
	};
}

export function configure_highlight(options: MarkdownHighlightOptions = {}): ResolvedHighlight {
	active = normalize_highlight(options);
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
	const h = await highlighters.get({ key: highlight_key(cfg), cfg });
	return h === STALE ? get_highlighter(cfg) : h;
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

/** Markup with each `{` and `}` as its character reference, so Svelte reads them as text. */
export function escape_braces(markup: string): string {
	return markup.replace(BRACE_OPEN_G, '&#123;').replace(BRACE_CLOSE_G, '&#125;');
}

/** A block as one HTML string. */
export function block_html(b: HighlightedBlock): string {
	const pre = b.attributes === null ? b.body : `<pre${b.attributes}>${b.body}</pre>`;
	return `${b.before}${pre}${b.after}`;
}

// @why a scrollable <pre> needs a tab stop to scroll by keyboard, and Svelte warns on one (test: test/markdown.test.ts › a code block keeps its tab stop and the page compiles with no warning about it)
export const TAB_STOP_OK = '<!-- svelte-ignore a11y_no_noninteractive_tabindex -->';

const TABINDEX = ' tabindex="0"';
const SLASH = 47;

/** Each `<pre>` of a block with a tab stop (`tabindex="0"` unless it has one) and `note` before
 *  it, in one pass.
 *  @heisenbench linear in b */
export function tab_stops(b: HighlightedBlock, note: string): HighlightedBlock {
	if (b.attributes !== null) {
		const has = next_tag(`<pre ${b.attributes}>`, 'pre', 0)?.attr('tabindex') !== undefined;
		return {
			...b,
			before: `${b.before}${note}`,
			attributes: has ? b.attributes : `${b.attributes}${TABINDEX}`
		};
	}
	const { body } = b;
	const parts: string[] = [];
	let at = 0;
	for (let t = next_tag(body, 'pre', 0); t !== null; t = next_tag(body, 'pre', t.next)) {
		parts.push(body.slice(at, t.start), note);
		at = t.start;
		if (t.attr('tabindex') !== undefined) continue;
		const close = body.charCodeAt(t.end - 2) === SLASH ? t.end - 2 : t.end - 1;
		parts.push(body.slice(at, close), TABINDEX);
		at = close;
	}
	if (!parts.length) return b;
	parts.push(body.slice(at));
	return { ...b, body: parts.join('') };
}

/** Each block a Svelte page shows, with its tab stops. */
export function svelte_blocks(h: HighlightConfig): HighlightConfig {
	return {
		...h,
		block(code, lang, meta, ctx) {
			const b = h.block(code, lang, meta, ctx);
			return b === null ? null : tab_stops(b, TAB_STOP_OK);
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
	const block = (meta: string): HighlightedBlock | null =>
		inner.marked(marked.source, fence.lang, meta, ctx, marked.overlays);
	const meta = typeof fence.meta.file === 'string' ? untitled(fence.raw_meta) : fence.raw_meta;
	const parts = fence_meta(`x ${meta}`).parts;
	if (!parts.includes('twoslash')) return block(meta);
	const plain_meta = parts.filter((p) => p !== 'twoslash').join(' ');
	if (!inner.checks(fence.lang)) {
		ctx.warn(
			'meta_prop_ignored',
			cfg.highlight.twoslash
				? `markdown.highlight.twoslash has no checker for ${fence.lang || 'a fence with no language'}, so this twoslash fence renders plain`
				: `markdown.highlight.twoslash is off, so this twoslash ${fence.lang} fence renders plain`
		);
		return block(plain_meta);
	}
	const markers = meta_markers(cfg, meta);
	if (marked.overlays.length) markers.push('+++ / --- marks');
	let plain: HighlightedBlock | null = null;
	if (!markers.length && cfg.highlight.annotations !== false && marked.source.includes('[!')) {
		plain = block(plain_meta);
		if (plain !== null && plain.code !== marked.source) markers.push('[!…] annotations');
	}
	if (!markers.length) return block(meta);
	ctx.warn(
		'meta_prop_ignored',
		`a twoslash ${fence.lang} fence cannot show ${markers.join(', ')}, so its twoslash is ignored`
	);
	return plain ?? block(plain_meta);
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

/** Where a snippet's code was written, for the warnings and failures it reports. */
export type CodePlace = { file: string; line: number; column: number };

const HIGHLIGHT_CALL: CodePlace = { file: 'highlight()', line: 1, column: 0 };

function snippet_context(place: CodePlace): Context {
	return {
		filename: undefined,
		unknown_language: (name) =>
			warn('content_markdown_warning', {
				...place,
				code: 'unknown_language',
				message: `no highlighter for the language ${name}, its code renders plain`
			}),
		warn: (code, message) => warn('content_markdown_warning', { ...place, code, message })
	};
}

/** One fence (or snippet) as HTML, through the same path a markdown fence takes. `place` is where
 *  its code was written, named by its warnings and failures.
 *  @heisenbench n log n in code */
export async function render_code(
	cfg: ResolvedHighlight,
	pipe: CodePipeline,
	config_key: ReadonlyArray<string>,
	code: string,
	lang: string,
	meta: string,
	place: CodePlace
): Promise<string> {
	await Promise.all(pipe.variants.map((g) => g.ready?.() ?? Promise.resolve()));
	let b: HighlightedBlock | null;
	try {
		const h = fence_highlighter(await get_highlighter(cfg), cfg, pipe, config_key, () => null);
		b = h.block(code, lang, meta, snippet_context(place));
	} catch (e) {
		if (e instanceof OgygiaError) throw e;
		throw new OgygiaError('content_markdown_compile_failed', {
			...place,
			message: e instanceof Error ? e.message : String(e)
		});
	}
	return b === null ? '' : block_html(tab_stops(b, ''));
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
	const cfg = options ? normalize_highlight(options, "highlight()'s ") : active;
	if (!cfg) throw new OgygiaError('content_highlight_unconfigured');
	const pipe = default_pipeline();
	return render_code(
		cfg,
		pipe,
		fence_config_key(cfg, pipe),
		code,
		lang,
		rawMeta ?? '',
		HIGHLIGHT_CALL
	);
}
