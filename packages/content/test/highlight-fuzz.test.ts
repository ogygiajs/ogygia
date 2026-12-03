/**
 * The code highlighter over generated code in every language the docs use, through the same
 * `highlight()` a markdown fence reaches: it never throws, its text is the code exactly, its markup
 * is a closed set of tags with every character escaped, each line's spans close on that line, its
 * time grows with the code and no faster, and one code highlights to one string. Generated fence
 * meta either reads or fails with a code, and ogygia's diff markers come out of the text exactly.
 * Seeded (314; OGYGIA_FUZZ_SEED, OGYGIA_FUZZ_RUNS).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { fc } from '@ogygia/config/sim';
import { dedent } from '@ogygia/core/plugin/utils';
import { highlight, type MarkdownHighlightOptions } from '../src/markdown/highlight.ts';
import { __set_fence_cache_dir } from '../src/markdown/fence-cache.ts';
import { render_snippet } from '../src/markdown/snippet.ts';
import { infostring } from '../src/markdown/code.ts';
import { diff_markers, inline_markers } from '../src/markdown/markers.ts';
import { OgygiaError } from '../src/messages/build.ts';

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

const BARE: MarkdownHighlightOptions = { wrapperClass: false };
const NO_ANNOTATIONS: MarkdownHighlightOptions = {
	wrapperClass: false,
	highlight: { annotations: [] }
};

let warn: ReturnType<typeof vi.spyOn>;
beforeAll(() => {
	warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	__set_fence_cache_dir(null);
});
afterAll(() => {
	warn.mockRestore();
	__set_fence_cache_dir(undefined);
});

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
	'&#123;',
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
	'// [!hl]',
	'// [!focus]',
	'# [!del]',
	'<!-- [!add] -->',
	'// [!code ++]',
	'/* [!err] */',
	'[!',
	'[!hl',
	'\uD800',
	'\uDC00',
	'﻿',
	' ',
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
	'&#39;': "'",
	'&#123;': '{',
	'&#125;': '}'
};
const ENTITY_G = /&(?:lt|gt|amp|quot|#39|#123|#125);/g;
const ENTITY_AT = /^&(?:lt|gt|amp|quot|#39|#123|#125);/;

/** The text a reader sees: the tags taken out and the entities read back. */
function text_of(html: string): string {
	return html.replace(/<[^>]*>/g, '').replace(ENTITY_G, (e) => ENTITIES[e]!);
}

/** What the highlighter shows of `source`: one leading and one trailing newline dropped, as a
 *  fence's are. */
function shown(source: string): string {
	return source.replace(/^\n/, '').replace(/\n$/, '');
}

const TAG = /<\/?([a-z]+)((?:\s+[a-z-]+="[^"<>{}]*")*)\s*>/gy;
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
		if (ch === '{' || ch === '}') return `a bare ${ch} at ${at}, which Svelte would read`;
		if (ch === '&' && !ENTITY_AT.test(html.slice(at, at + 6))) return `a bare & at ${at}`;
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
				await highlight(c, l, BARE);
			}),
			props
		);
	});

	it('with no annotations, its text is the code exactly, `[!` and all', async () => {
		await fc.assert(
			fc.asyncProperty(lang, code, async (l, c) => {
				expect(text_of(await highlight(c, l, NO_ANNOTATIONS))).toBe(shown(c));
			}),
			props
		);
	});

	it('its markup is pre, code and span tags only, balanced, around escaped text', async () => {
		await fc.assert(
			fc.asyncProperty(lang, code, async (l, c) => {
				const html = await highlight(c, l, BARE);
				expect(malformed(html), html).toBeNull();
			}),
			props
		);
	});

	it('every line closes the spans it opens', async () => {
		await fc.assert(
			fc.asyncProperty(lang, code, async (l, c) => {
				const html = await highlight(c, l, BARE);
				expect(line_leaks(html), html).toBeNull();
			}),
			props
		);
	});

	it('one code highlights to one string, whatever was highlighted between', async () => {
		await fc.assert(
			fc.asyncProperty(lang, code, lang, code, async (l, c, l2, c2) => {
				const first = await highlight(c, l, BARE);
				await highlight(c2, l2, BARE);
				expect(await highlight(c, l, BARE)).toBe(first);
			}),
			props
		);
	});
});

const STATEMENT = fc.constantFrom('let a = 1;', 'f(x);', 'return b;', 'const c = "s";', 'x++;');

describe('annotation markers', () => {
	const VERBS = ['hl', 'em', 'focus', 'dim', 'add', 'del', 'mod', 'err', 'warn', 'info'] as const;
	const line = fc.tuple(STATEMENT, fc.option(fc.constantFrom(...VERBS), { nil: undefined }));

	it('a whole-comment marker comes out of the text with its comment, and only it', async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.constantFrom('typescript', 'javascript'),
				fc.array(line, { minLength: 1, maxLength: 6 }),
				async (l, rows) => {
					const source = rows.map(([s, v]) => (v ? `${s} // [!${v}]` : s)).join('\n');
					const html = await highlight(source, l, BARE);
					expect(text_of(html)).toBe(rows.map(([s]) => s).join('\n'));
					expect(malformed(html), html).toBeNull();
				}
			),
			props
		);
	});
});

describe("ogygia's diff markers", () => {
	const PLAIN = fc.stringMatching(/^[a-z0-9=;().][a-z0-9 =;().]{0,9}$/);
	const segment = fc.oneof(
		PLAIN.map((s) => ({ written: s, text: s, marked: false })),
		fc
			.tuple(fc.constantFrom('+++', '---'), fc.stringMatching(/^[a-z0-9]{1,6}$/))
			.map(([m, s]) => ({ written: `${m}${s}${m}`, text: s, marked: true }))
	);
	const row = fc.tuple(
		fc.constantFrom('', '+++ ', '--- '),
		fc.array(segment, { minLength: 1, maxLength: 4 })
	);
	const opts = { code: { meta: [infostring(), diff_markers(), inline_markers()] } };

	it('regression (seed 314): an empty first line before a marked one keeps both lines', async () => {
		const { html } = await render_snippet(opts, '\n+++a+++', 'typescript');
		expect(lines_of(html)).toHaveLength(1);
		expect(text_of(/<pre[\s\S]*<\/pre>/.exec(html)![0])).toBe('a');
	});

	it('regression (seed 314): an unmarked line in a marked block loses its trailing blanks', async () => {
		const { html } = await render_snippet(opts, '; \n+++a+++', 'typescript');
		expect(text_of(/<pre[\s\S]*<\/pre>/.exec(html)![0])).toBe(';\na');
	});

	it('regression: a bare marker on the last line marks an empty line, inside the fence', async () => {
		const { html } = await render_snippet(opts, 'let a;\n+++', 'typescript');
		expect(lines_of(html)).toHaveLength(2);
		expect(lines_of(html)[1]).toContain('og-diff-add');
	});

	it('the markers come out of the text exactly (a marked block loses its trailing blanks), and each marked line or span is classed', async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.constantFrom('typescript', 'javascript', 'svelte', 'css', 'bash'),
				fc.array(row, { minLength: 1, maxLength: 5 }),
				async (l, rows) => {
					const source = rows
						.map(([p, segs]) => `${p}${segs.map((s) => s.written).join('')}`)
						.join('\n');
					const marked = rows.some(([p, segs]) => p || segs.some((s) => s.marked));
					const expected = rows
						.map(([, segs]) => {
							const text = segs.map((s) => s.text).join('');
							return marked ? text.trimEnd() : text;
						})
						.join('\n');
					const { html } = await render_snippet(opts, source, l);
					const pre = /<pre[\s\S]*<\/pre>/.exec(html)![0];
					expect(text_of(pre)).toBe(expected);
					expect(line_leaks(pre), pre).toBeNull();
					const lines = lines_of(pre);
					for (const [i, [p, segs]] of rows.entries()) {
						if (p === '+++ ') expect(lines[i]).toContain('og-diff-add');
						if (p === '--- ') expect(lines[i]).toContain('og-diff-remove');
						if (!p) expect(lines[i]).not.toContain('og-diff');
						if (segs.some((s) => s.marked)) expect(lines[i]).toContain('og-mark');
					}
				}
			),
			props
		);
	});
});

describe('generated fence meta', () => {
	const META_PIECES = [
		'{1}',
		'{2}',
		'{1,2}',
		'{1-2}',
		'{0}',
		'{9}',
		'{2-1}',
		'{-1}',
		'{a}',
		'{}',
		'/a/',
		'/x/',
		'//',
		'/',
		'title="a.ts"',
		'title="',
		'title=a',
		'[a.ts]',
		'[',
		']',
		'showLineNumbers',
		'showLineNumbers{3}',
		'startLine=0',
		'ins={1}',
		'del={9}',
		'mark=x',
		'collapse={1}',
		'tabs',
		'"',
		"'",
		'=',
		'{{1}}',
		'\\',
		'<x>',
		'&'
	];
	const meta = fc
		.array(
			fc.oneof(
				{ weight: 4, arbitrary: fc.constantFrom(...META_PIECES) },
				{ weight: 1, arbitrary: fc.string({ maxLength: 6 }) }
			),
			{ maxLength: 5 }
		)
		.map((p) => p.join(' '));
	const BEYOND = /line \d+ is beyond the fence|line range \d+-\d+ runs backwards/;

	it('reads, or fails with a code that names a line range the fence cannot hold', async () => {
		await fc.assert(
			fc.asyncProperty(lang, meta, async (l, m) => {
				try {
					const html = await highlight('a = 1\nb = 2', l, BARE, m);
					expect(malformed(html), html).toBeNull();
				} catch (e) {
					expect(e).toBeInstanceOf(OgygiaError);
					expect((e as { code: string }).code).toBe('content_markdown_compile_failed');
					expect((e as Error).message).toMatch(BEYOND);
				}
			}),
			props
		);
	});

	it('a meta with no line range reads, whatever else it holds', async () => {
		await fc.assert(
			fc.asyncProperty(
				lang,
				meta.filter((m) => !/\{[^}]*\}/.test(m)),
				async (l, m) => {
					const html = await highlight('a = 1\nb = 2', l, BARE, m);
					expect(malformed(html), html).toBeNull();
				}
			),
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
		['lone surrogates', (n) => '\uD800a'.repeat(n)],
		['annotation markers', (n) => 'x // [!hl]\n'.repeat(n)]
	];

	it('never throws on any of them, in any language', async () => {
		for (const l of LANGS) {
			for (const [, make] of SHAPES) await highlight(make(2000), l, BARE);
		}
	}, 120_000);

	const fastest = async (c: string, l: string, tries: number): Promise<number> => {
		let best = Infinity;
		for (let i = 0; i < tries; i++) {
			const t = performance.now();
			await highlight(c, l, BARE);
			best = Math.min(best, performance.now() - t);
		}
		return best;
	};

	/**
	 * How much longer 16x the shape takes than the shape: about 16 when the time is linear, 256
	 * when it is quadratic. Each size is timed at its fastest of several runs, so a busy machine
	 * slows a run but not the fastest one.
	 */
	const growth = async (l: string, make: (n: number) => string): Promise<number> => {
		const small = await fastest(make(500), l, 15);
		const large = await fastest(make(8000), l, 5);
		return large / Math.max(small, 0.05);
	};

	/** Between linear (16) and quadratic (256), three times from each. */
	const LINEAR_BOUND = 56;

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

	it('takes time that grows with the code, not faster (16x the code, well under 256x the time)', async () => {
		const slow: string[] = [];
		for (const l of LANGS) {
			for (const [name, make] of SHAPES) {
				if (QUADRATIC.has(`${l} ${name}`)) continue;
				let ratio = await growth(l, make);
				if (ratio > LINEAR_BOUND) ratio = Math.min(ratio, await growth(l, make));
				if (ratio > LINEAR_BOUND) slow.push(`${l} ${name}: ${ratio.toFixed(1)}x`);
			}
		}
		expect(slow).toEqual([]);
	}, 300_000);

	for (const known of QUADRATIC) {
		it.fails(`twinkleplop (https://github.com/pngwn/twinkleplop/issues/QUADRATIC): ${known} take time that grows with the code (it grows with its square)`, async () => {
			const [l, ...rest] = known.split(' ');
			const make = SHAPES.find(([name]) => name === rest.join(' '))![1];
			expect(await growth(l!, make)).toBeLessThan(LINEAR_BOUND);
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
				const open = await highlight(`const a = /x\n${body}`, 'typescript', BARE);
				const closed = await highlight(`const a = /x/\n${body}`, 'typescript', BARE);
				expect(after_first(open)).toEqual(after_first(closed));
			}),
			props
		);
	});

	const KEPT: ReadonlyArray<[string, string, string, readonly string[]]> = [
		['html', "<p>it's here</p>", '<p>its here</p>', ['<p>hi</p>', '<a href="x">y</a>']],
		['html', '<!-- "x -->', '<!-- x -->', ['<p>hi</p>', '<b>b</b>']],
		['bash', "# it's here", '# its here', ['ls -la', 'cd /tmp && echo ok']],
		['markdown', 'a `b', 'a `b`', ['', '# Title', '- item']],
		['markdown', 'it\'s "here', 'its here', ['', '# Title', 'more *text*']],
		['css', "/* it's */", '/* its */', ['a { color: red }', 'b { margin: 0 }']],
		['typescript', "// it's", '// its', TAILS],
		['svelte', "<p>it's</p>", '<p>its</p>', ['<p>{a}</p>', '<b>b</b>']]
	];

	for (const [l, open_line, closed_line, tails] of KEPT) {
		it(`in ${l}, a quote in ${JSON.stringify(open_line)} colors only its own line`, async () => {
			await fc.assert(
				fc.asyncProperty(
					fc.array(fc.constantFrom(...tails), { minLength: 1, maxLength: 4 }),
					async (t) => {
						const body = t.join('\n');
						const open = await highlight(`${open_line}\n${body}`, l, BARE);
						const closed = await highlight(`${closed_line}\n${body}`, l, BARE);
						expect(after_first(open)).toEqual(after_first(closed));
					}
				),
				props
			);
		});
	}

	const OPEN_STRINGS: ReadonlyArray<[string, string, string, readonly string[]]> = [
		['typescript', 'const a = "x', 'const a = "x"', TAILS],
		['typescript', "const a = 'x", "const a = 'x'", TAILS],
		['javascript', 'const a = "x', 'const a = "x"', TAILS],
		['css', 'a { content: "x', 'a { content: "x"', ['color: red; }', 'b { margin: 0 }']],
		['json', '{"a": "x', '{"a": "x"', ['"b": 1}', '"c": [1, 2]']],
		['bash', 'echo it\\"s', 'echo its', ['ls -la', 'cd /tmp && echo ok']]
	];

	for (const [l, open_line, closed_line, tails] of OPEN_STRINGS) {
		it.fails(`twinkleplop (https://github.com/pngwn/twinkleplop/issues/UNCLOSED): in ${l}, ${open_line} colors only its own line`, async () => {
			await fc.assert(
				fc.asyncProperty(
					fc.array(fc.constantFrom(...tails), { minLength: 1, maxLength: 4 }),
					async (t) => {
						const body = t.join('\n');
						const open = await highlight(`${open_line}\n${body}`, l, BARE);
						const closed = await highlight(`${closed_line}\n${body}`, l, BARE);
						expect(after_first(open)).toEqual(after_first(closed));
					}
				),
				props
			);
		});
	}

	it.fails('twinkleplop (https://github.com/pngwn/twinkleplop/issues/UNCLOSED): in a Svelte script, an unclosed string colors only its own line', async () => {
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
			await highlight(open, 'svelte', BARE),
			await highlight(closed, 'svelte', BARE)
		];
		expect(lines_of(open_html).slice(2)).toEqual(lines_of(closed_html).slice(2));
	});
});

describe('the shiki notation, when an app adds it', () => {
	it.fails('twinkleplop (https://github.com/pngwn/twinkleplop/issues/NOTATION): a [!code ++] inside a comment leaves no run of spaces in it', async () => {
		const { default_annotations, shiki_notation } = await import('mdsvex/highlight');
		const html = await highlight('const a = 1; // keep [!code ++] this', 'typescript', {
			wrapperClass: false,
			highlight: { annotations: [...default_annotations, shiki_notation()] }
		});
		expect(text_of(html)).toBe('const a = 1; // keep this');
	});
});
