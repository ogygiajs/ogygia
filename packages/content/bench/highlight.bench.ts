import { bench } from '@bench/heisenbench/bench';
import { create_highlight, load_default_languages, type HighlightConfig } from 'mdsvex/highlight';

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

for (const known of QUADRATIC) {
	const [lang, ...rest] = known.split(' ');
	const make = SHAPES.find(([name]) => name === rest.join(' '))![1];
	bench(`highlight: ${known}, as the code grows (quadratic, twinkleplop#191)`, run, {
		setup: async () => ({ hl: await highlighter(), source: make(SIZE), langs: [lang!] }),
		scale: (ctx, k) => ({ ...ctx, source: make(SIZE * k) })
	});
}
