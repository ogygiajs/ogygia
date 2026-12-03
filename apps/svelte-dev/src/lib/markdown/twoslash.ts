/**
 * Twoslash on script fences, as svelte.dev runs it: a `MetaParser` that marks a `js`, `ts` or
 * `svelte` fence `twoslash`, so the highlighter type-checks it, shows its hovers, and reads its
 * `// @errors` / `// @filename` / `// ---cut---` directives. A `js` or `ts` fence gets svelte.dev's
 * hidden preamble first: the svelte and kit types, and stand-ins for `$lib/*`, `$env/*` and
 * `./$types`, which a snippet imports but no file holds.
 *
 * The corpus is written for svelte.dev's own setup, so some fences do not type-check here. Each
 * fence is tried first with the same twoslash the highlighter uses: one that fails renders without
 * twoslash, as one with `+++` / `---` marks does (twoslash drops marks:
 * https://github.com/pngwn/twinkleplop/issues/193). Such a fence loses its directives and what
 * sits above its cut.
 */
import type { Fence, MetaParser, Variant, VariantGenerator } from '@ogygia/content/markdown';
import { create_highlighter } from '@twinkleplop/twoslash';
import { create_highlighter as create_svelte_highlighter } from '@twinkleplop/twoslash-svelte';

type Twoslash = (code: string) => string;

const TWOSLASH_RE = /(?:^|\s)twoslash(?:\s|$)/;
const CUT_G = /\/\/ ---cut(?:-before|-after|-start|-end)?---/g;
const MARKS_RE = /\+\+\+[\s\S]*?\+\+\+|---[\s\S]*?---/;
const KIT_RE = /\$app\/|@sveltejs\/kit|\$service-worker/;
const LIB_IMPORT_G = /from\s+['"](\$lib\/[^'"]+)['"]/g;
const DIRECTIVE_RE =
	/^\s*\/\/ @(?:errors|filename|noErrors|noErrorValidation|lib|module|moduleResolution|target|strict)\b.*$/;
const CUT_LINE_RE = /^\s*\/\/ ---cut---\s*$/;

const BUILDERS: ReadonlyMap<string, () => Twoslash> = new Map([
	['js', () => create_highlighter({ lang: 'js' })],
	['ts', () => create_highlighter({ lang: 'ts' })],
	['svelte', () => create_svelte_highlighter()]
]);

/** The hidden files a `js` or `ts` snippet type-checks against, ending in its own file and the cut. */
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

/** A fence's code as shown without twoslash: what is above its last cut, and its directives, out. */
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

/** Twoslash where it type-checks: `meta()` marks a fence, `variants()` checks each variant a
 *  generator makes of it (a JS fence's TS version too). */
export class TwoslashFences {
	readonly #built = new Map<string, Twoslash>();
	readonly #checked = new Map<string, boolean>();

	#checks(lang: string, source: string): boolean {
		const key = `${lang}\0${source}`;
		let ok = this.#checked.get(key);
		if (ok !== undefined) return ok;
		let run = this.#built.get(lang);
		if (run === undefined) this.#built.set(lang, (run = BUILDERS.get(lang)!()));
		try {
			run(source);
			ok = true;
			// oxlint-disable-next-line ogygia/no-silent-failures -- a fence that does not type-check here renders without twoslash, as svelte.dev's throws: false did
		} catch {
			ok = false;
		}
		this.#checked.set(key, ok);
		return ok;
	}

	meta(): MetaParser {
		return (fence) => {
			if (!BUILDERS.has(fence.lang) || TWOSLASH_RE.test(fence.raw_meta)) return fence;
			if (MARKS_RE.test(fence.source.replace(CUT_G, ''))) return plain(fence);
			const source =
				fence.lang === 'svelte' ? fence.source : preamble(fence.lang, fence.source) + fence.source;
			const marked = { ...fence, raw_meta: `${fence.raw_meta} twoslash`.trim(), source };
			return this.#checks(fence.lang, source) ? marked : plain(marked);
		};
	}

	variants(generator: VariantGenerator): VariantGenerator {
		const checks = (lang: string, source: string) => this.#checks(lang, source);
		return {
			pref: generator.pref,
			get cache_key() {
				return generator.cache_key;
			},
			ready: () => generator.ready?.() ?? Promise.resolve(),
			generate: (fence: Fence): Variant[] | null =>
				generator
					.generate(fence)
					?.map((v) =>
						TWOSLASH_RE.test(v.fence.raw_meta) && !checks(v.fence.lang, v.fence.source)
							? { ...v, fence: plain(v.fence) }
							: v
					) ?? null
		};
	}
}
