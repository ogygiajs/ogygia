import { bench } from '@bench/heisenbench/bench';
import { dedent } from '@ogygia/core/plugin/utils';
import { create_highlight, load_default_languages, type HighlightConfig } from 'mdsvex/highlight';
import {
	configure_highlight,
	fence_config_key,
	highlight,
	render_code,
	type ResolvedHighlight
} from '../src/markdown/highlight.ts';
import { __set_fence_cache_dir } from '../src/markdown/fence-cache.ts';
import { infostring, type CodePipeline } from '../src/markdown/code.ts';
import { diff_markers, inline_markers } from '../src/markdown/markers.ts';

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

const SIZE = 200;

const CTX = {
	filename: undefined,
	unknown_language: () => {},
	warn: () => {}
};

type Case = { hl: HighlightConfig; source: string; langs: readonly string[] };

const highlighter = async (): Promise<HighlightConfig> =>
	create_highlight({ languages: await load_default_languages() });

const run = ({ hl, source, langs }: Case): number => {
	let out = 0;
	for (const lang of langs) out += hl.block(source, lang, '', CTX)?.code.length ?? 0;
	return out;
};

for (const [name, make] of SHAPES) {
	const langs = LANGS.filter((l) => !QUADRATIC.has(`${l} ${name}`));
	bench(`highlight: ${name} in every language, as the code grows (linear)`, run, {
		setup: async () => ({ hl: await highlighter(), source: make(SIZE), langs }),
		scale: (ctx, k) => ({ ...ctx, source: make(SIZE * k) })
	});
}

const ALONE = dedent`
	a
	---
`;
const DIFF_LINES = dedent`
	+++ let a = 1;
	--- let b = 2;
`;

const OWN_SHAPES: ReadonlyArray<[string, (n: number) => string]> = [
	['one long line', (n) => 'a = b + c; '.repeat(n)],
	['many lines', (n) => 'let x = 1;\n'.repeat(n)],
	['inline --- marks on one line', (n) => 'a---b '.repeat(n)],
	['inline +++ and --- pairs on one line', (n) => 'a+++b+++c---d--- '.repeat(n)],
	['unpaired inline marks on one line', (n) => 'a +++ b '.repeat(n)],
	['twoslash cuts on one line', (n) => 'a ---cut--- '.repeat(n)],
	['--- alone on many lines', (n) => `${ALONE}\n`.repeat(n)],
	['+++ / --- diff lines', (n) => `${DIFF_LINES}\n`.repeat(n)]
];

const MARKED: CodePipeline = {
	meta: [infostring(), diff_markers(), inline_markers()],
	variants: []
};
const AT = { file: '/app/src/x.ts', line: 1, column: 0 };

type Own = {
	code: string;
	meta: string;
	cfg: ResolvedHighlight;
	key: string[];
};

const own_setup = async (code: string): Promise<Own> => {
	__set_fence_cache_dir(null);
	const cfg = configure_highlight();
	const key = fence_config_key(cfg, MARKED);
	await render_code(cfg, MARKED, key, 'x', 'ts', '', AT);
	await highlight('x', 'ts', {});
	return { code, meta: '{1}', cfg, key };
};

for (const [name, make] of OWN_SHAPES) {
	bench(
		`highlight(): ${name}, as the code grows (linear)`,
		({ code, meta }: Own) => highlight(code, 'ts', {}, meta),
		{
			setup: () => own_setup(make(SIZE)),
			scale: (ctx, k) => ({ ...ctx, code: make(SIZE * k) })
		}
	);
	bench(
		`a fence with both marker dialects: ${name}, as the code grows (linear)`,
		({ code, meta, cfg, key }: Own) => render_code(cfg, MARKED, key, code, 'ts', meta, AT),
		{
			setup: () => own_setup(make(SIZE)),
			scale: (ctx, k) => ({ ...ctx, code: make(SIZE * k) })
		}
	);
}

for (const known of QUADRATIC) {
	const [lang, ...rest] = known.split(' ');
	const make = SHAPES.find(([name]) => name === rest.join(' '))![1];
	bench(`highlight: ${known}, as the code grows (quadratic, twinkleplop#191)`, run, {
		setup: async () => ({ hl: await highlighter(), source: make(SIZE), langs: [lang!] }),
		scale: (ctx, k) => ({ ...ctx, source: make(SIZE * k) })
	});
}
