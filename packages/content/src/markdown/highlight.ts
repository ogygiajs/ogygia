const ESCAPE_BACKSLASH = /\\/g;
const ESCAPE_BACKTICK = /`/g;
const ESCAPE_INTERPOLATION = /\$\{/g;
const LEADING_LF = /^\n/;
const TRAILING_LF = /\n$/;
const CODE_ID_META_RE = /ogygia-code-id=(\S+)/;
const CODE_ID_META_STRIP_RE = /\s*ogygia-code-id=\S+/;

import {
	add,
	del,
	dim,
	em,
	err,
	focus,
	hl,
	info,
	mod,
	warn as warn_marker
} from '@twinkleplop/annotation';
import { shiki_notation } from '@twinkleplop/annotation/shiki';
import {
	to_html,
	type AnnotationIssue,
	type LanguageFn,
	type OverlayItem,
	type RenderOptions,
	type TokenizeResult
} from '@twinkleplop/core';
import { parse_meta } from '@twinkleplop/markdown-core';
import { cache, flights, STALE, type Flights } from '@ogygia/machine';
import { attr } from '@ogygia/core/plugin/utils';
import { render_fence, default_pipeline, type CodePipeline } from './code-render.ts';
import { fence_key, fence_cache_get, fence_cache_set } from './fence-cache.ts';
import type { SerializedRegion } from '../region-store.ts';
import { OgygiaError, warn } from '../messages/build.ts';
import { app_identity, cache_identity } from './cache-identity.ts';
import {
	ALIASES,
	canonical_language,
	LANGUAGES,
	load_language,
	type LanguageModule
} from './languages.ts';
import { take_marks } from './marks.ts';
import type { Fence } from './code.ts';

/** How markdown fences, snippets and remotes are highlighted (twinkleplop, at build time only). */
export type MarkdownHighlightOptions = {
	/**
	 * The languages to highlight (default: every language the highlighter has). A fence in any
	 * other language renders as plain code. Each language also answers to its usual aliases
	 * (`ts`, `js`, `sh`, `yml`, `md`, …).
	 */
	langs?: string[];
	/**
	 * Class on the wrapper around the highlighted HTML (default `'code-only'`).
	 * Pass `false` for the bare `<pre>`.
	 */
	wrapperClass?: string | false;
};

const DEFAULT_WRAPPER = 'code-only';
const CLASS_NAME = 'twinkleplop';
const LINE_CLASS = 'highlight';
const WORD_CLASS = 'highlighted-word';
const PLAIN: Pick<TokenizeResult, 'tokens' | 'token_types'> = {
	tokens: new Uint32Array(0),
	token_types: []
};

export type ResolvedHighlight = {
	langs: string[];
	wrapperClass: string | false;
};

type HighlightFn = (input: string, render?: RenderOptions) => string;

type Highlighter = { by_name: ReadonlyMap<string, HighlightFn> };

let active: ResolvedHighlight | null = null;

const MAX_HIGHLIGHTERS = 4;

type HighlighterAsk = { key: string; cfg: ResolvedHighlight };

function on_annotation_issue(issue: AnnotationIssue): void {
	warn('content_code_annotation', {
		kind: issue.kind,
		message: issue.message,
		line: issue.position.line
	});
}

const ANNOTATIONS = {
	annotation: {
		plugins: [hl, em, focus, dim, add, del, mod, err, warn_marker, info, shiki_notation()],
		on_error: on_annotation_issue
	}
};

async function start_highlighter(cfg: ResolvedHighlight): Promise<Highlighter> {
	const wanted = new Set<string>();
	for (const name of cfg.langs) {
		const lang = canonical_language(name);
		if (lang !== undefined) wanted.add(lang);
	}
	if (wanted.has('markdown')) wanted.add('yaml');
	const names = [...wanted];
	const modules = await Promise.all(names.map((n) => load_language(n)!));
	const by_lang = new Map<string, LanguageModule>(names.map((n, i) => [n, modules[i]!]));
	const fns = new Map<string, HighlightFn>();
	const tokenizers: Record<string, LanguageFn> = {};
	for (const [name, module] of by_lang) {
		if (name === 'markdown') continue;
		fns.set(name, module.language(ANNOTATIONS));
		tokenizers[name] = module.tokenize(ANNOTATIONS);
	}
	const md = by_lang.get('markdown');
	if (md) {
		for (const [alias, lang] of aliases_for(by_lang)) tokenizers[alias] ??= tokenizers[lang]!;
		fns.set(
			'markdown',
			md.language({ ...ANNOTATIONS, languages: tokenizers, front_matter: tokenizers.yaml })
		);
	}
	return { by_name: fns };
}

function aliases_for(loaded: ReadonlyMap<string, unknown>): Array<[string, string]> {
	return [...ALIASES].filter(([, lang]) => loaded.has(lang));
}

const highlighters: Flights<
	HighlighterAsk,
	Highlighter,
	Pick<HighlighterAsk, 'key'>
> = flights.keyed<HighlighterAsk>()({
	name: 'code highlighter',
	key: ['key'],
	ignore: { cfg: 'every config with one key has the same languages' },
	keep: 0,
	run: ({ cfg }) => start_highlighter(cfg)
});

const kept = cache<string, Highlighter>({
	name: 'code highlighters',
	max: MAX_HIGHLIGHTERS
});

export function normalize_highlight(options: MarkdownHighlightOptions = {}): ResolvedHighlight {
	return {
		langs: [...(options.langs ?? LANGUAGES)],
		wrapperClass: options.wrapperClass === undefined ? DEFAULT_WRAPPER : options.wrapperClass
	};
}

const REMOVED_OPTIONS: readonly string[] = ['themes', 'defaultColor', 'transformers'];

/** Refuse an option the Shiki highlighter took, so a config written for it fails loudly, not
 *  silently. */
export function refuse_removed_options(options: object | null | undefined, where: string): void {
	if (!options) return;
	for (const key of REMOVED_OPTIONS) {
		if (Object.hasOwn(options, key)) {
			throw new OgygiaError('content_highlight_option_removed', { option: `${where}${key}` });
		}
	}
}

export function configure_highlight(options: MarkdownHighlightOptions = {}): ResolvedHighlight {
	refuse_removed_options(options, 'markdown.');
	active = normalize_highlight(options);
	return active;
}

export function get_highlight_config(): ResolvedHighlight | null {
	return active;
}

/** What tells one highlighter config's output from another's. */
export function highlight_key(cfg: ResolvedHighlight): string {
	return `twinkleplop|${cfg.langs.join(',')}`;
}

async function get_highlighter(cfg: ResolvedHighlight) {
	const key = highlight_key(cfg);
	const have = kept.get(key);
	if (have !== undefined) return have;
	const h = await highlighters.get({ key, cfg });
	if (h === STALE) return h;
	if (kept.peek(key) === undefined) kept.set(key, h);
	return h;
}

export function wrap_html(html: string, wrapperClass: string | false): string {
	if (!wrapperClass) return html;
	return `<div class="${wrapperClass}">${html}</div>`;
}

/** Escape for embedding inside a Svelte `{@html \`…\`}` template (mdsvex highlighter). */
export function escape_svelte(html: string): string {
	return html
		.replace(ESCAPE_BACKSLASH, '\\\\')
		.replace(ESCAPE_BACKTICK, '\\`')
		.replace(ESCAPE_INTERPOLATION, '\\${');
}

/** Wrap plain fence HTML in the svelte-embeddable form the COMPONENT path needs. The region emitter
 *  reverses this exactly (see `region-emit.ts` `unescape_svelte`) — the pair is a lossless codec. */
export function fence_embed(plain_html: string) {
	return `{@html \`${escape_svelte(plain_html)}\`}`;
}

function line_count(code: string): number {
	let n = 1;
	for (let i = 0; i < code.length; i++) if (code.charCodeAt(i) === 10) n++;
	return n;
}

function occurrences(code: string, text: string): number[] {
	const out: number[] = [];
	if (!text) return out;
	for (let at = code.indexOf(text); at !== -1; at = code.indexOf(text, at + text.length)) {
		out.push(at);
	}
	return out;
}

function meta_render(code: string, lang: string, raw_meta: string): RenderOptions {
	const fail = (reason: string): never => {
		throw new OgygiaError('content_code_meta_invalid', { lang, meta: raw_meta, reason });
	};
	const meta = parse_meta(raw_meta, fail);
	const overlays: OverlayItem[] = [];
	const lines = line_count(code);
	for (const group of meta.line_groups) {
		for (const entry of group.lines) {
			const [from, to] = typeof entry === 'number' ? [entry, entry] : entry;
			if (from < 1 || to > lines)
				fail(`line ${from < 1 ? from : to} is beyond the fence's ${lines} lines`);
			if (to < from) fail(`line range ${from}-${to} runs backwards`);
		}
		overlays.push({ lines: group.lines, class: LINE_CLASS });
	}
	for (const group of meta.word_groups) {
		const found = occurrences(code, group.text);
		const last = Math.min(group.to ?? found.length, found.length);
		for (let n = group.from ?? 1; n <= last; n++) {
			const start = found[n - 1]!;
			overlays.push({ start, end: start + group.text.length, class: WORD_CLASS });
		}
	}
	return {
		...(overlays.length ? { overlays } : {}),
		...(meta.line_numbers !== undefined ? { line_numbers: meta.line_numbers } : {})
	};
}

function render_block(
	h: Highlighter,
	source: string,
	lang: string,
	raw_meta: string,
	fence_meta: Fence['meta'] | undefined
): string {
	const trimmed = source.replace(LEADING_LF, '').replace(TRAILING_LF, '');
	const marked = take_marks(trimmed, lang, fence_meta);
	const code = marked.source;
	const from_meta = meta_render(code, lang, raw_meta);
	const overlays = [...(from_meta.overlays ?? []), ...marked.overlays];
	const render: RenderOptions = {
		class_name: CLASS_NAME,
		attributes: { tabindex: 0 },
		...from_meta,
		...(overlays.length ? { overlays } : {})
	};
	const name = canonical_language(lang);
	const fn = name === undefined ? undefined : h.by_name.get(name);
	return fn ? fn(code, render) : to_html(code, PLAIN as TokenizeResult, render);
}

/**
 * Highlight a code string. Uses the config from the last {@link markdown} call, or pass options
 * explicitly. `rawMeta` is the fence's infostring after the language: its conventions apply
 * (`{1,3-4}` line highlights, `/word/` highlights, `showLineNumbers`).
 */
export async function highlight(
	code: string,
	lang: string = 'typescript',
	options?: MarkdownHighlightOptions,
	rawMeta?: string
): Promise<string> {
	return highlight_fence(code, lang, options ? normalize_highlight(options) : active, rawMeta);
}

async function highlight_fence(
	code: string,
	lang: string,
	cfg: ResolvedHighlight | null,
	raw_meta = '',
	fence_meta?: Fence['meta']
): Promise<string> {
	if (!cfg) {
		throw new OgygiaError('content_highlight_unconfigured');
	}
	const highlighter = await get_highlighter(cfg);
	if (highlighter === STALE) return highlight_fence(code, lang, cfg, raw_meta, fence_meta);
	return render_block(highlighter, code, lang, raw_meta, fence_meta);
}

/** Pull the `ogygia-code-id=<id>` token that `remarkCodeIds` stashed on the fence meta. Returns the
 *  id (or null) so the highlighter can stamp it onto the `<pre>` — the build-time half of the stable
 *  `slug-code-<hash>` permalink id (see `remark-code-ids.ts`). Matches an unquoted, space-free id. */
function pluck_code_id(meta: string | undefined | null): string | null {
	if (!meta) return null;
	const m = CODE_ID_META_RE.exec(meta);
	return m ? m[1]! : null;
}

/** The config fingerprint that addresses a fence in the cache — everything that shapes output EXCEPT
 *  the per-fence (lang, meta, code): the languages, the meta parsers' and variant generators' code
 *  and options (`cache_identity`), each variant's `cache_key`, and the app's installs and config
 *  (`installed`, which its caller reads once). `cacheSalt` covers what none of those hold. */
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

export function create_mdsvex_highlighter(
	cfg: ResolvedHighlight,
	pipeline?: CodePipeline,
	cache_salt = '',
	installed: () => string = app_identity
) {
	const pipe = pipeline ?? default_pipeline();
	let config_key: string[] | null = null;
	return async function content_mdsvex_highlighter(
		code: string,
		lang: string | undefined,
		meta?: string | null
	): Promise<string> {
		config_key ??= fence_config_key(cfg, pipe, cache_salt, installed());
		const { html } = await render_code_region(cfg, pipe, config_key, code, lang, meta);
		return fence_embed(html);
	};
}

/**
 * The core fence → SERIALIZED REGION step — shared by the mdsvex highlighter (which then embeds the
 * html) and `import.meta.og.code()` (which inlines the `{ html }` as a prebaked region). Runs the
 * meta/variant/highlight pipeline, stamps `data-lang`/`data-file`/id onto the `<pre>`, and rides the
 * content-addressed fence cache — so the same snippet renders once across a whole build. `config_key`
 * is the config fingerprint (languages, pipeline, salt) already assembled by the caller.
 */
export async function render_code_region(
	cfg: ResolvedHighlight,
	pipe: CodePipeline,
	config_key: ReadonlyArray<string>,
	code: string,
	lang: string | undefined,
	meta?: string | null
): Promise<SerializedRegion> {
	const key = fence_key([...config_key, lang ?? '', meta ?? '', code]);
	const cached = fence_cache_get(key);
	if (cached != null) return cached;

	const raw_meta = (meta ?? '').replace(CODE_ID_META_STRIP_RE, '').trim();
	const hl = (fence: Fence) =>
		highlight_fence(fence.source, fence.lang || 'text', cfg, fence.raw_meta, fence.meta);

	const { html, count, file } = await render_fence(code, lang || 'text', raw_meta, pipe, hl);

	const id = pluck_code_id(meta);
	let plain: string;
	if (count > 1) {
		const tagged = id
			? html.replace('<div class="og-code"', () => `<div${String(attr('id', id))} class="og-code"`)
			: html;
		plain = wrap_html(tagged, cfg.wrapperClass);
	} else {
		const lang_attr = attr('data-lang', lang && lang !== 'text' ? lang : null);
		const attrs = `${String(lang_attr)}${String(attr('id', id))}${String(attr('data-file', file || null))}`;
		const tagged = attrs ? html.replace('<pre ', () => `<pre${attrs} `) : html;
		plain = wrap_html(tagged, cfg.wrapperClass);
	}
	const out: SerializedRegion = { html: plain };
	fence_cache_set(key, out);
	return out;
}
