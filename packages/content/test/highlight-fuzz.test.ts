// The code highlighter over generated code in every language the docs use, through the same
// `highlight()` a markdown fence reaches: it never throws, its text is the code exactly, its markup
// is a closed set of tags with every character escaped, each line's spans close on that line, its
// time grows with the code and no faster, and one code highlights to one string. Seeded (314;
// OGYGIA_FUZZ_SEED, OGYGIA_FUZZ_RUNS).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { fc } from '@ogygia/config/sim';
import { dedent } from '@ogygia/core/plugin/utils';
import { highlight } from '../src/markdown/highlight.ts';
import { warm_highlighter } from './_highlight-warm.ts';

const LANGS = [
	'svelte',
	'typescript',
	'javascript',
	'html',
	'css',
	'json',
	'bash',
	'markdown',
	'diff'
] as const;

const RUNS = Number(process.env.OGYGIA_FUZZ_RUNS ?? 100);
const SEED = Number(process.env.OGYGIA_FUZZ_SEED ?? 314);

warm_highlighter({}, 'svelte');

let warn: ReturnType<typeof vi.spyOn>;
beforeAll(() => {
	warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterAll(() => warn.mockRestore());

const SYNTAX = [
	'"',
	"'",
	'`',
	'${',
	'}',
	'{',
	'(',
	')',
	'[',
	']',
	'<',
	'>',
	'</',
	'/>',
	'/*',
	'*/',
	'//',
	'<!--',
	'-->',
	'\\',
	'#',
	'$',
	'&',
	'&amp;',
	'=',
	';',
	':',
	',',
	'.',
	'/',
	'*',
	'**',
	'_',
	'+',
	'-',
	'---',
	'+++',
	'@',
	'|',
	'\n',
	'\n',
	'\r\n',
	'\t',
	' ',
	'  ',
	'<script>',
	'</script>',
	'<style>',
	'</style>',
	'{#if a}',
	'{/if}',
	'{@html x}',
	'```',
	'# ',
	'- ',
	'> ',
	'const',
	'let',
	'function',
	'class',
	'import',
	'export',
	'return',
	'true',
	'null',
	'0x1f',
	'1.5e3',
	'echo',
	'if',
	'then',
	'fi',
	'<<EOF',
	'EOF',
	'@media',
	'!important',
	'@@ -1 +1 @@',
	'// [!code ++]',
	'// [!code focus]',
	'# [!code --]',
	'<!-- [!code highlight] -->',
	'// [!code error]',
	'[!code',
	'\uD800',
	'\uDC00',
	'﻿',
	' ',
	'\u0000'
];

const piece = fc.oneof(
	{ weight: 4, arbitrary: fc.constantFrom(...SYNTAX) },
	{ weight: 1, arbitrary: fc.string({ unit: 'binary', maxLength: 6 }) },
	{ weight: 1, arbitrary: fc.string({ maxLength: 8 }) }
);
const code = fc.array(piece, { maxLength: 60 }).map((p) => p.join(''));
const lang = fc.constantFrom(...LANGS);

const ENTITIES: Readonly<Record<string, string>> = {
	'&lt;': '<',
	'&gt;': '>',
	'&amp;': '&',
	'&quot;': '"',
	'&#39;': "'"
};

/** The text a reader sees: the tags taken out and the entities read back. */
function text_of(html: string): string {
	return html.replace(/<[^>]*>/g, '').replace(/&(?:lt|gt|amp|quot|#39);/g, (e) => ENTITIES[e]!);
}

/** What the highlighter shows of `source`: one leading and one trailing newline dropped, as a
 *  fence's are. */
function shown(source: string): string {
	return source.replace(/^\n/, '').replace(/\n$/, '');
}

const TAG = /<\/?([a-z]+)((?:\s+[a-z-]+="[^"<>]*")*)\s*>/gy;
const ALLOWED: ReadonlySet<string> = new Set(['pre', 'code', 'span']);

/** Why `html` is not a closed set of tags around escaped text, or `null`. */
function malformed(html: string): string | null {
	const stack: string[] = [];
	let at = 0;
	while (at < html.length) {
		const ch = html[at]!;
		if (ch === '<') {
			TAG.lastIndex = at;
			const m = TAG.exec(html);
			if (!m) return `a stray < at ${at}`;
			const name = m[1]!;
			if (!ALLOWED.has(name)) return `a <${name}> tag`;
			if (m[0].startsWith('</')) {
				if (stack.pop() !== name) return `a </${name}> that closes nothing open`;
			} else stack.push(name);
			at = TAG.lastIndex;
			continue;
		}
		if (ch === '>') return `a stray > at ${at}`;
		if (ch === '&' && !/^&(?:lt|gt|amp|quot|#39);/.test(html.slice(at, at + 6)))
			return `a bare & at ${at}`;
		if (ch === '"' || ch === "'") return `an unescaped ${ch} at ${at}`;
		at++;
	}
	return stack.length ? `unclosed ${stack.join(', ')}` : null;
}

/** The body of each line: the markup between `<code>` and `</code>`, split on the newlines. */
function lines_of(html: string): string[] {
	const body = /<code>([\s\S]*)<\/code>/.exec(html)?.[1] ?? '';
	return body.split('\n');
}

/** Why a line's spans do not all close on that line, or `null`. */
function line_leaks(html: string): string | null {
	for (const [i, line] of lines_of(html).entries()) {
		const opens = line.match(/<span\b/g)?.length ?? 0;
		const closes = line.match(/<\/span>/g)?.length ?? 0;
		if (opens !== closes) return `line ${i + 1} opens ${opens} spans and closes ${closes}`;
	}
	return null;
}

const props = { seed: SEED, numRuns: RUNS };

describe('the highlighter over generated code', () => {
	it('never throws, whatever the code', async () => {
		await fc.assert(
			fc.asyncProperty(lang, code, async (l, c) => {
				await highlight(c, l, {});
			}),
			props
		);
	});

	it('its text is the code exactly (no annotation markers in it)', async () => {
		await fc.assert(
			fc.asyncProperty(
				lang,
				code.filter((c) => !c.includes('[!')),
				async (l, c) => {
					expect(text_of(await highlight(c, l, {}))).toBe(shown(c));
				}
			),
			props
		);
	});

	it('its markup is pre, code and span tags only, balanced, around escaped text', async () => {
		await fc.assert(
			fc.asyncProperty(lang, code, async (l, c) => {
				const html = await highlight(c, l, {});
				expect(malformed(html), html).toBeNull();
			}),
			props
		);
	});

	it('every line closes the spans it opens', async () => {
		await fc.assert(
			fc.asyncProperty(lang, code, async (l, c) => {
				const html = await highlight(c, l, {});
				expect(line_leaks(html), html).toBeNull();
			}),
			props
		);
	});

	it('one code highlights to one string, whatever was highlighted between', async () => {
		await fc.assert(
			fc.asyncProperty(lang, code, lang, code, async (l, c, l2, c2) => {
				const first = await highlight(c, l, {});
				await highlight(c2, l2, {});
				expect(await highlight(c, l, {})).toBe(first);
			}),
			props
		);
	});
});

describe('the highlighter on hostile shapes', () => {
	const SHAPES: ReadonlyArray<[string, (n: number) => string]> = [
		['deep parens', (n) => `${'('.repeat(n)}a${')'.repeat(n)}`],
		['deep braces', (n) => '{'.repeat(n) + '}'.repeat(n)],
		['deep brackets', (n) => '['.repeat(n) + ']'.repeat(n)],
		['unclosed parens', (n) => '('.repeat(n)],
		['unclosed braces', (n) => '{'.repeat(n)],
		['nested tags', (n) => '<a>'.repeat(n) + '</a>'.repeat(n)],
		['unclosed tags', (n) => '<a '.repeat(n)],
		['template nesting', (n) => '`${'.repeat(n) + '}`'.repeat(n)],
		['quotes', (n) => '"'.repeat(n)],
		['apostrophes', (n) => "'".repeat(n)],
		['backticks', (n) => '`'.repeat(n)],
		['unclosed comments', (n) => '/*'.repeat(n)],
		['unclosed html comments', (n) => '<!--'.repeat(n)],
		['backslashes', (n) => '\\'.repeat(n)],
		['one long line', (n) => 'a = b + c; '.repeat(n)],
		['many lines', (n) => 'x\n'.repeat(n)],
		['emphasis runs', (n) => '*_'.repeat(n)],
		['lone surrogates', (n) => '\uD800a'.repeat(n)]
	];

	it('never throws on any of them, in any language', async () => {
		for (const l of LANGS) {
			for (const [, make] of SHAPES) await highlight(make(2000), l, {});
		}
	}, 120_000);

	const time = async (c: string, l: string): Promise<number> => {
		let best = Infinity;
		for (let i = 0; i < 5; i++) {
			const t = performance.now();
			await highlight(c, l, {});
			best = Math.min(best, performance.now() - t);
		}
		return best;
	};

	/** How much longer 8x the shape takes than the shape: about 8 when the time is linear, 64 when
	 *  it is quadratic. */
	const growth = async (l: string, make: (n: number) => string): Promise<number> =>
		(await time(make(8000), l)) / Math.max(await time(make(1000), l), 0.05);

	const QUADRATIC: ReadonlySet<string> = new Set([
		'typescript deep parens',
		'typescript unclosed parens',
		'typescript unclosed tags',
		'typescript template nesting',
		'typescript backticks',
		'javascript deep parens',
		'javascript unclosed parens',
		'javascript template nesting',
		'javascript backticks'
	]);

	it('takes time that grows with the code, not faster (8x the code, well under 64x the time)', async () => {
		const slow: string[] = [];
		for (const l of LANGS) {
			for (const [name, make] of SHAPES) {
				if (QUADRATIC.has(`${l} ${name}`)) continue;
				const ratio = await growth(l, make);
				if (ratio > 24) slow.push(`${l} ${name}: ${ratio.toFixed(1)}x`);
			}
		}
		expect(slow).toEqual([]);
	}, 300_000);

	for (const known of QUADRATIC) {
		it.fails(`twinkleplop: ${known} take time that grows with the code (it grows with its square)`, async () => {
			const [l, ...rest] = known.split(' ');
			const make = SHAPES.find(([name]) => name === rest.join(' '))![1];
			expect(await growth(l!, make)).toBeLessThan(24);
		}, 60_000);
	}
});

describe('a string left open ends at its line', () => {
	const TAILS = [
		'const b = 2;',
		'let c = d + 1;',
		'function f(x) { return x * 2; }',
		'a.b(c, [1, 2]);',
		'if (x) y();'
	];
	const tail = fc.array(fc.constantFrom(...TAILS), { minLength: 1, maxLength: 4 });

	/** The markup of every line after the first. */
	const after_first = (html: string): string[] => lines_of(html).slice(1);

	it('an unclosed regex in TypeScript colors only its own line', async () => {
		await fc.assert(
			fc.asyncProperty(tail, async (t) => {
				const body = t.join('\n');
				const open = await highlight(`const a = /x\n${body}`, 'typescript', {});
				const closed = await highlight(`const a = /x/\n${body}`, 'typescript', {});
				expect(after_first(open)).toEqual(after_first(closed));
			}),
			props
		);
	});

	const OPEN_STRINGS: ReadonlyArray<[string, string, string, readonly string[]]> = [
		['typescript', 'const a = "x', 'const a = "x"', TAILS],
		['typescript', "const a = 'x", "const a = 'x'", TAILS],
		['javascript', 'const a = "x', 'const a = "x"', TAILS],
		['css', 'a { content: "x', 'a { content: "x"', ['color: red; }', 'b { margin: 0 }']],
		['json', '{"a": "x', '{"a": "x"', ['"b": 1}', '"c": [1, 2]']]
	];

	for (const [l, open_line, closed_line, tails] of OPEN_STRINGS) {
		it.fails(`twinkleplop: in ${l}, ${open_line} colors only its own line`, async () => {
			await fc.assert(
				fc.asyncProperty(
					fc.array(fc.constantFrom(...tails), { minLength: 1, maxLength: 4 }),
					async (t) => {
						const body = t.join('\n');
						const open = await highlight(`${open_line}\n${body}`, l, {});
						const closed = await highlight(`${closed_line}\n${body}`, l, {});
						expect(after_first(open)).toEqual(after_first(closed));
					}
				),
				props
			);
		});
	}

	it.fails('twinkleplop: in a Svelte script, an unclosed string colors only its own line', async () => {
		const open = dedent`
			<script>
			const a = "x
			const b = 2;
			</script>
		`;
		const closed = dedent`
			<script>
			const a = "x"
			const b = 2;
			</script>
		`;
		const [open_html, closed_html] = [
			await highlight(open, 'svelte', {}),
			await highlight(closed, 'svelte', {})
		];
		expect(lines_of(open_html).slice(2)).toEqual(lines_of(closed_html).slice(2));
	});
});
