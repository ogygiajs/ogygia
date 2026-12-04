/**
 * The whole markdown compile over generated pages: prose with markup and entities, headings with
 * and without `{#id}`, fences in many languages with meta, `:::` containers, code groups and tab
 * groups, under the options that change the page (element overrides, the `<pre>` slot, heading
 * anchors, the code wrapper, a variant generator, the region emit). A page either compiles or
 * fails with a code; one page compiles to one module; the module is a Svelte component Svelte
 * accepts with no warning (a code block's tab stop included); a page the region emit bakes keeps
 * every fence's text, and its search sections hold
 * no fence. Seeded (2334; OGYGIA_FUZZ_SEED, OGYGIA_FUZZ_RUNS).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { compile as svelte_compile } from 'svelte/compiler';
import { fc } from '@ogygia/config/sim';
import { dedent } from '@ogygia/core/plugin/utils';
import { __set_build_cache_root } from '@ogygia/compiler';
import { markup_text } from '@ogygia/core/internal/instruments';
import { ogygiaPreprocess, type MarkdownOptions } from '../src/markdown/index.ts';
import { __set_fence_cache_dir } from '../src/markdown/fence-cache.ts';
import type { PageSection } from '../src/markdown/sections.ts';

const RUNS = Number(process.env.OGYGIA_FUZZ_RUNS ?? 60);
const SEED = Number(process.env.OGYGIA_FUZZ_SEED ?? 2334);
const props = { seed: SEED, numRuns: RUNS };

const F = '```';
const REGION_RE = /export const __ogygia_region = \{ html: (".*") \};\n/;
const SECTIONS_RE = /export const __ogygia_sections = (\[.*?\]);\n/s;
const ENTITY_G = /&(?:#(\d+)|#x([\da-f]+)|(lt|gt|amp|quot|apos));/gi;
const WS_G = /\s+/g;
const NAMED: Readonly<Record<string, string>> = {
	lt: '<',
	gt: '>',
	amp: '&',
	quot: '"',
	apos: "'"
};

const WORDS = [
	'region',
	'a &lt; b',
	'x &amp; y',
	'1 > 0',
	'"quoted"',
	"it's",
	'`a < b`',
	'`{x}`',
	'**bold**',
	'_em_',
	'[link](/x)',
	'<b>tag</b>',
	'\\{escaped\\}',
	'50%',
	'$5',
	'C:\\path',
	'~~gone~~',
	'é ü 字',
	'&#123;'
] as const;

const CODE = [
	'<',
	'>',
	'&',
	'&amp;',
	'{',
	'}',
	'`',
	'${x}',
	'\\',
	'"',
	"'",
	'</pre>',
	'<script>',
	'</script>',
	'<!--',
	'-->',
	'let x = 1;',
	'</div>',
	'@html',
	'{#if a}',
	'x',
	' '
] as const;

const LANGS = ['ts', 'js', 'svelte', 'bash', 'css', 'json', 'md', 'html', 'nope', ''] as const;
const METAS = ['', 'title=a.ts', 'showLineNumbers', '/x/', '{1}'] as const;

type Block = { md: string; code: string[] };

const words = fc
	.array(fc.constantFrom(...WORDS), { minLength: 1, maxLength: 6 })
	.map((w) => w.join(' '));
const code_line = fc
	.array(fc.constantFrom(...CODE), { minLength: 1, maxLength: 6 })
	.map((p) => p.join('').trim())
	.filter((l) => l.length > 0 && !l.startsWith('```'));
const code = fc.array(code_line, { minLength: 1, maxLength: 4 });
const fence = (lang: string, meta: string, lines: string[]) =>
	`${F}${lang}${meta ? ` ${meta}` : ''}\n${lines.join('\n')}\n${F}`;

const block: fc.Arbitrary<Block> = fc.oneof(
	words.map((w) => ({ md: w, code: [] })),
	fc
		.tuple(fc.integer({ min: 2, max: 4 }), words, fc.boolean(), fc.nat(99))
		.map(([d, w, own, n]) => ({
			md: `${'#'.repeat(d)} ${w}${own ? ` {#own-${n}}` : ''}`,
			code: []
		})),
	fc
		.tuple(fc.constantFrom(...LANGS), fc.constantFrom(...METAS), code)
		.map(([l, m, c]) => ({ md: fence(l, m, c), code: c })),
	words.map((w) => ({ md: `> ${w}`, code: [] })),
	fc.tuple(fc.constantFrom('tip', 'warning', 'details'), words).map(([k, w]) => ({
		md: dedent`
				::: ${k}
				${w}
				:::
			`,
		code: []
	})),
	fc.tuple(code, code).map(([a, b]) => ({
		md: dedent`
			::: code-group
			${fence('bash', '[a]', a)}
			${fence('bash', '[b]', b)}
			:::
		`,
		code: [...a, ...b]
	})),
	fc.tuple(words, words).map(([a, b]) => ({
		md: dedent`
			::: tabs
			== One
			${a}
			== Two
			${b}
			:::
		`,
		code: []
	}))
);

const page = fc.array(block, { minLength: 1, maxLength: 8 }).map((bs) => ({
	source: bs.map((b) => b.md).join('\n\n'),
	code: bs.flatMap((b) => b.code),
	grouped: bs.some((b) => b.md.startsWith('::: code-group') || b.md.startsWith('::: tabs'))
}));

const casing = {
	pref: { name: 'case', values: ['lower', 'upper'], default: 'lower' },
	generate: (f: { lang: string; source: string }) =>
		f.lang === 'bash'
			? [
					{ label: 'lower', value: 'lower', fence: f },
					{ label: 'UPPER', value: 'upper', fence: { ...f, source: f.source.toUpperCase() } }
				]
			: null
};

const options: fc.Arbitrary<MarkdownOptions> = fc.record(
	{
		overrides: fc.constantFrom<MarkdownOptions['overrides']>(
			false,
			true,
			{ tags: ['pre'] },
			{ tags: ['a', 'code'] }
		),
		headingAnchors: fc.boolean(),
		wrapperClass: fc.constantFrom<MarkdownOptions['wrapperClass']>(false, 'og-wrap'),
		region: fc.boolean(),
		code: fc.constantFrom<MarkdownOptions['code']>(undefined, {
			variants: [casing as never]
		})
	},
	{ requiredKeys: [] }
);

/** One page compiled by a preprocess of its own: the module, or the code it failed with. */
async function compile(
	source: string,
	o: MarkdownOptions,
	file: string
): Promise<{ code: string } | { error: string }> {
	try {
		const out = await ogygiaPreprocess(o).markup?.({ content: source, filename: file });
		return { code: (out as { code: string }).code };
	} catch (e) {
		const coded = (e as { code?: unknown }).code;
		if (typeof coded !== 'string') throw e;
		return { error: coded };
	}
}

const decoded = (text: string): string =>
	text.replace(ENTITY_G, (_, dec: string, hex: string, name: string) =>
		dec
			? String.fromCodePoint(Number(dec))
			: hex
				? String.fromCodePoint(Number.parseInt(hex, 16))
				: NAMED[name.toLowerCase()]!
	);

/** Text with no whitespace: a tag the highlighter writes between two tokens reads as a space. */
const squeezed = (text: string): string => text.replace(WS_G, '');

let warn: ReturnType<typeof vi.spyOn>;
beforeAll(() => {
	warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	__set_fence_cache_dir(null);
	__set_build_cache_root(null);
});
afterAll(() => {
	warn.mockRestore();
	__set_fence_cache_dir(undefined);
});

describe('generated pages through the whole markdown compile', () => {
	it('a page compiles to one module, or fails with a code, the same each time', async () => {
		let n = 0;
		const errors = new Map<string, number>();
		await fc.assert(
			fc.asyncProperty(page, options, async (p, o) => {
				const file = `/x/fuzz-${n++}.md`;
				const first = await compile(p.source, o, file);
				const again = await compile(p.source, o, file);
				expect(again).toEqual(first);
				if ('error' in first) {
					expect(first.error).toMatch(/^content_/);
					errors.set(first.error, (errors.get(first.error) ?? 0) + 1);
				}
			}),
			props
		);
		const failed = [...errors.values()].reduce((a, b) => a + b, 0);
		expect(failed, JSON.stringify([...errors])).toBeLessThan(n / 4);
	});

	it('a compiled page is a component Svelte accepts', async () => {
		let n = 0;
		await fc.assert(
			fc.asyncProperty(page, options, async (p, o) => {
				const file = `/x/fuzz-svelte-${n++}.md`;
				const out = await compile(p.source, o, file);
				if ('error' in out) return;
				const { warnings } = svelte_compile(out.code, { filename: file, generate: 'server' });
				expect(warnings.map((w) => w.code)).toEqual([]);
			}),
			props
		);
	});

	it('a page the region emit bakes keeps every fence line as text, and no fence line reaches its sections', async () => {
		let n = 0;
		const plain: MarkdownOptions = { region: true, overrides: false };
		await fc.assert(
			fc.asyncProperty(
				page.filter((p) => !p.grouped && p.code.length > 0),
				async (p) => {
					const out = await compile(p.source, plain, `/x/fuzz-region-${n++}.md`);
					if ('error' in out) return;
					const m = REGION_RE.exec(out.code);
					expect(m).not.toBeNull();
					const html = JSON.parse(m![1]!) as string;
					const text = squeezed(decoded(markup_text(html)));
					for (const line of p.code) expect(text).toContain(squeezed(line));
					const sections = JSON.parse(SECTIONS_RE.exec(out.code)![1]!) as PageSection[];
					const read = sections.map((s) => s.text).join('\n');
					for (const line of p.code) if (line.length > 8) expect(read).not.toContain(line);
				}
			),
			props
		);
	});
});
