/**
 * Twoslash on script fences, as svelte.dev runs it: a `MetaParser` that marks a `js`, `ts` or
 * `svelte` fence `twoslash`, so the highlighter type-checks it, shows its hovers, and reads its
 * `// @errors` / `// @filename` / `// ---cut---` directives. A `js` or `ts` fence gets svelte.dev's
 * hidden preamble first: the svelte and kit types, and stand-ins for `$lib/*`, `$env/*` and
 * `./$types`, which a snippet imports but no file holds.
 *
 * The corpus is written for svelte.dev's own setup, so some fences do not type-check here. The
 * twoslash highlighters render such a fence plain, as one with `+++` / `---` marks is (twoslash
 * drops marks: https://github.com/pngwn/twinkleplop/issues/193). Such a fence loses its directives
 * and what sits above its cut.
 */
import type { Fence, MetaParser } from '@ogygia/content/markdown';
import type { HighlightConfig, HtmlHighlighter } from 'mdsvex/highlight';
import { create_highlighter } from '@twinkleplop/twoslash';
import { create_highlighter as create_svelte_highlighter } from '@twinkleplop/twoslash-svelte';

type PlainContext = Parameters<HighlightConfig['block']>[3];

type TwoslashCode =
	| 'twoslash_unchecked'
	| 'twoslash_plain_warning'
	| 'twoslash_plain_unknown_language'
	| 'twoslash_plain_missing';

function said(code: TwoslashCode, message: string): string {
	return `[svelte-dev] ${code}: ${message}`;
}

class TwoslashError extends Error {
	readonly code: TwoslashCode;

	constructor(code: TwoslashCode, message: string) {
		super(said(code, message));
		this.code = code;
	}
}

const PLAIN_CONTEXT: PlainContext = {
	filename: undefined,
	unknown_language: (name) =>
		console.warn(said('twoslash_plain_unknown_language', `no plain highlighter for ${name}`)),
	warn: (code, message) => console.warn(said('twoslash_plain_warning', `${code}: ${message}`))
};

const TWOSLASH_RE = /(?:^|\s)twoslash(?:\s|$)/;
const CUT_G = /\/\/ ---cut(?:-before|-after|-start|-end)?---/g;
const MARKS_RE = /\+\+\+[\s\S]*?\+\+\+|---[\s\S]*?---/;
const KIT_RE = /\$app\/|@sveltejs\/kit|\$service-worker/;
const LIB_IMPORT_G = /from\s+['"](\$lib\/[^'"]+)['"]/g;
const DIRECTIVE_RE =
	/^\s*\/\/ @(?:errors|filename|noErrors|noErrorValidation|lib|module|moduleResolution|target|strict)\b.*$/;
const CUT_LINE_RE = /^\s*\/\/ ---cut---\s*$/;

const LANGS: ReadonlySet<string> = new Set(['js', 'ts', 'svelte']);

/** The hidden files a `js` or `ts` snippet type-checks against, ending in its own file and the
 *  cut. */
export function preamble(lang: string, source: string): string {
	const lines: string[] = ['// @filename: injected.d.ts', '/// <reference types="svelte" />'];
	if (KIT_RE.test(source)) lines.push('/// <reference types="@sveltejs/kit" />');
	for (const m of source.matchAll(LIB_IMPORT_G))
		lines.push(`declare module '${m[1]}' { const x: any; export = x; export default x; }`);
	if (source.includes('$env/'))
		lines.push(
			`declare module '$env/dynamic/private' { export const env: Record<string, string>; }`,
			`declare module '$env/dynamic/public' { export const env: Record<string, string>; }`,
			`declare module '$env/static/private' { export const API_KEY: string; }`,
			`declare module '$env/static/public' { export const PUBLIC_URL: string; }`
		);
	if (source.includes('./$types') && !source.includes('@filename: $types'))
		lines.push(
			`// @filename: $types.d.ts`,
			`import type * as Kit from '@sveltejs/kit';`,
			`export type PageLoad = Kit.Load<Record<string, any>>;`,
			`export type PageServerLoad = Kit.ServerLoad<Record<string, any>>;`,
			`export type LayoutLoad = Kit.Load<Record<string, any>>;`,
			`export type LayoutServerLoad = Kit.ServerLoad<Record<string, any>>;`,
			`export type RequestHandler = Kit.RequestHandler<Record<string, any>>;`,
			`export type Actions = Kit.Actions<Record<string, any>>;`,
			`export type PageProps = { data: Record<string, any>; form: any };`,
			`export type LayoutProps = { data: Record<string, any>; children: any };`,
			`export type EntryGenerator = () => Promise<Array<Record<string, string>>> | Array<Record<string, string>>;`
		);
	lines.push(`// @filename: ${lang === 'ts' ? 'index.ts' : 'index.js'}`, '// ---cut---');
	return `${lines.join('\n')}\n`;
}

/** A fence's code as shown without twoslash: what is above its last cut, and its directives,
 *  out. */
export function without_directives(source: string): string {
	let lines = source.split('\n');
	const cut = lines.findLastIndex((l) => CUT_LINE_RE.test(l));
	if (cut !== -1) lines = lines.slice(cut + 1);
	lines = lines.filter((l) => !DIRECTIVE_RE.test(l));
	while (lines.length && lines[0]!.trim() === '') lines.shift();
	return lines.join('\n');
}

function plain(fence: Fence): Fence {
	return {
		...fence,
		raw_meta: fence.raw_meta.replace(TWOSLASH_RE, ' ').trim(),
		source: without_directives(fence.source)
	};
}

/** Marks every `js`, `ts` and `svelte` fence `twoslash`, a script one behind the hidden preamble.
 *  A fence with `+++` / `---` marks stays plain. */
export function twoslash_meta(): MetaParser {
	return (fence) => {
		if (!LANGS.has(fence.lang) || TWOSLASH_RE.test(fence.raw_meta)) return fence;
		if (MARKS_RE.test(fence.source.replace(CUT_G, ''))) return plain(fence);
		const source =
			fence.lang === 'svelte' ? fence.source : preamble(fence.lang, fence.source) + fence.source;
		return { ...fence, raw_meta: `${fence.raw_meta} twoslash`.trim(), source };
	};
}

function plain_html(plain: HighlightConfig, lang: string, code: string): string {
	const b = plain.block(without_directives(code), lang, '', PLAIN_CONTEXT);
	if (b === null)
		throw new TwoslashError('twoslash_plain_missing', `no plain highlighter for ${lang}`);
	const pre = b.attributes === null ? b.body : `<pre${b.attributes}>${b.body}</pre>`;
	return `${b.before}${pre}${b.after}`;
}

function on_first_use(build: () => HtmlHighlighter): HtmlHighlighter {
	let built: HtmlHighlighter | null = null;
	return (code, render) => (built ??= build())(code, render);
}

/**
 * svelte.dev's twoslash, as mdsvex's map of language to highlighter. A fence that does not
 * type-check here renders through `plain` instead, without its directives or what sits above its
 * cut, as svelte.dev's `throws: false` did.
 */
export function twoslash_highlighters(plain: HighlightConfig): Record<string, HtmlHighlighter> {
	const fallback = (lang: string) => (error: unknown, code: string) => {
		const shown = without_directives(code);
		console.warn(
			said(
				'twoslash_unchecked',
				`the ${lang} fence that starts "${shown.split('\n', 1)[0]}" does not type-check here, so it renders without twoslash: ${error instanceof Error ? error.message : String(error)}`
			)
		);
		return plain_html(plain, lang, code);
	};
	return {
		javascript: on_first_use(() => create_highlighter({ lang: 'js', on_error: fallback('js') })),
		typescript: on_first_use(() => create_highlighter({ lang: 'ts', on_error: fallback('ts') })),
		svelte: on_first_use(() => create_svelte_highlighter({ on_error: fallback('svelte') }))
	};
}
