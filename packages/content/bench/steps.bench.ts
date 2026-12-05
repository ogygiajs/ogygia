import { bench } from '@bench/heisenbench/bench';
import { dedent } from '@ogygia/core/plugin/utils';
import { refuse_options } from '../src/markdown/options.ts';
import {
	configure_highlight,
	highlight,
	__heisenbench as highlight_private
} from '../src/markdown/highlight.ts';
import { diff_markers, inline_markers } from '../src/markdown/markers.ts';
import { first_cause } from '../src/messages/cause.ts';
import { TAB_STOP_OK } from '../src/markdown/document.ts';
import { __set_fence_cache_dir, type HighlightedBlock } from '../src/markdown/fence-cache.ts';
import { text_ranges } from '../src/markdown/text-ranges.ts';
import { mapped_line } from '../src/markdown/tabs.ts';
import { page_sections } from '../src/site/search-sections.ts';
import { __heisenbench as markdown_index } from '../src/markdown/preprocess.ts';
import { __heisenbench as search } from '../src/site/search.ts';
import type { Heading } from '../src/index.ts';

const { check_twoslash, is_map, language_of, on_first_use, tab_stops } = highlight_private;

const SIZE = 200;
const F = '```';

const message_length = (e: unknown): number => (e instanceof Error ? e.message : String(e)).length;

class Fresh {
	#round = 0;
	of(text: string): string {
		return `${text}\n${this.#round++}\n`;
	}
}

const quiet = () => {
	__set_fence_cache_dir(null);
	console.warn = () => {};
};

const offered = (n: number): { options: object; keys: ReadonlySet<string> } => {
	const keys = Array.from({ length: n }, (_, i) => `optionKey${i}`);
	return { options: Object.fromEntries(keys.map((k) => [k, true])), keys: new Set(keys) };
};

bench(
	'markdown options: a config of many offered keys is checked (linear)',
	({ options, keys }) => (refuse_options(options, 'markdown.', keys), keys.size),
	{ setup: () => offered(SIZE), scale: (_ctx, k) => offered(SIZE * k) }
);

bench(
	'markdown options: a snake_case key fails, listing many options (linear)',
	({ keys }) => {
		try {
			refuse_options({ option_key: true }, 'markdown.', keys);
			return 0;
		} catch (e) {
			return message_length(e);
		}
	},
	{ setup: () => offered(SIZE), scale: (_ctx, k) => offered(SIZE * k) }
);

bench('markdown.highlight: every setting, checked and named', () =>
	Object.keys(
		configure_highlight({
			wrapperClass: false,
			highlight: {
				languages: {},
				defaultLanguage: 'ts',
				onUnknownLanguage: 'plain',
				lineNumbers: true,
				annotations: false,
				render: {},
				twoslash: false
			}
		}).highlight
	).length);

const block = (pres: number): HighlightedBlock => ({
	before: '',
	attributes: null,
	body: Array.from({ length: pres }, (_, i) =>
		i % 3 === 0 ? '<pre tabindex="-1"><code>a</code></pre>' : '<pre class="p"><code>a</code></pre>'
	).join('<p>b</p>'),
	after: '',
	props: '',
	code: '',
	code_template: null,
	live: null,
	dropped: null
});

bench(
	'tab stops: a block of many <pre> (linear)',
	({ b }) => tab_stops(b, TAB_STOP_OK).body.length,
	{ setup: () => ({ b: block(SIZE) }), scale: (_ctx, k) => ({ b: block(SIZE * k) }) }
);

bench('tab stops: a block with its <pre> attributes apart', () =>
	tab_stops({ ...block(0), attributes: ' class="twinkleplop"' }, TAB_STOP_OK).attributes!.length);

const fake = (code: string): string => `<pre><code>${code.length}</code></pre>`;

const aliases = (depth: number): Record<string, string> =>
	Object.fromEntries(
		Array.from({ length: depth }, (_, i) => [
			`alias${i}`,
			i + 1 === depth ? 'typescript' : `alias${i + 1}`
		])
	);

bench(
	'twoslash languages: a fence name that is an alias of an alias (linear)',
	({ all }) => language_of(all, 'alias0').length,
	{ setup: () => ({ all: aliases(SIZE) }), scale: (_ctx, k) => ({ all: aliases(SIZE * k) }) }
);

const map_of = (n: number): Record<string, typeof fake> =>
	Object.fromEntries(Array.from({ length: n }, (_, i) => [`lang${i}`, fake]));

bench(
	'twoslash map: a map of many languages is checked and read as one (linear)',
	({ twoslash }) => (check_twoslash(twoslash), is_map(twoslash) ? 1 : 0),
	{
		setup: () => ({ twoslash: map_of(SIZE) }),
		scale: (_ctx, k) => ({ twoslash: map_of(SIZE * k) })
	}
);

bench('twoslash map: { svelte: true } is not a map, and a mixed object is refused', () => {
	check_twoslash({ svelte: true });
	let n = is_map({ svelte: true }) ? 1 : 0;
	try {
		check_twoslash({ svelte: true, typescript: fake });
	} catch (e) {
		n += message_length(e);
	}
	return n;
});

bench('twoslash checker: built at its first fence, kept for the next', () => {
	const run = on_first_use(() => fake);
	return run('a') + run('b');
});

const MAP = { highlight: { twoslash: { typescript: fake } } };

const warmed = async <T>(options: object, ctx: T): Promise<T> => {
	quiet();
	await highlight('x', 'ts', options);
	return ctx;
};

bench(
	'twoslash fence: a meta of many parts read for what twoslash cannot show (linear)',
	async ({ meta, fresh }) => (await highlight(fresh.of('let a = 1;'), 'ts', MAP, meta)).length,
	{
		setup: () => warmed(MAP, { meta: `{1} ${'word '.repeat(SIZE)}twoslash`, fresh: new Fresh() }),
		scale: (ctx, k) => ({ meta: `{1} ${'word '.repeat(SIZE * k)}twoslash`, fresh: ctx.fresh })
	}
);

bench(
	'twoslash fence: a [!hl] annotation renders it without twoslash',
	async ({ fresh }) =>
		(await highlight(fresh.of('let a = 1; // [!hl]'), 'ts', MAP, 'twoslash')).length,
	{ setup: () => warmed(MAP, { fresh: new Fresh() }) }
);

bench(
	'titled fence: a title and many meta parts (linear)',
	async ({ meta, fresh }) => (await highlight(fresh.of('let a = 1;'), 'ts', {}, meta)).length,
	{
		setup: () => warmed({}, { meta: `title="a.ts" ${'[x] '.repeat(SIZE)}`, fresh: new Fresh() }),
		scale: (ctx, k) => ({ meta: `title="a.ts" ${'[x] '.repeat(SIZE * k)}`, fresh: ctx.fresh })
	}
);

const crlf_page = (n: number): string =>
	Array.from(
		{ length: n },
		(_, i) => `Line ${i} with \`code\`.\r\n\r\n${F}ts\r\nlet a${i} = 1;\r\n${F}\r\n`
	).join('\r\n');

const lf_page = (n: number): string => crlf_page(n).replaceAll('\r\n', '\n');

bench(
	'text ranges: a long CRLF page and a long LF page, their code spans and fences (linear)',
	({ crlf, lf, fresh }) =>
		text_ranges(fresh.of(crlf), '/app/src/content/a.md').length +
		text_ranges(fresh.of(lf), '/app/src/content/b.md').length,
	{
		setup: () => ({ crlf: crlf_page(SIZE / 4), lf: lf_page(SIZE / 4), fresh: new Fresh() }),
		scale: (ctx, k) => ({
			crlf: crlf_page((SIZE / 4) * k),
			lf: lf_page((SIZE / 4) * k),
			fresh: ctx.fresh
		})
	}
);

bench(
	'text ranges: a page mdsvex refuses fails with a code',
	({ fresh }) => {
		try {
			return text_ranges(fresh.of('a[^1] b'), '/app/src/content/a.md').length;
		} catch (e) {
			return message_length(e);
		}
	},
	{ setup: () => ({ fresh: new Fresh() }) }
);

const sectioned = (n: number): { text: string; headings: Heading[] } => {
	const headings: Heading[] = [];
	const parts = ['Lead.'];
	for (let i = 0; i < n; i++) {
		headings.push({ depth: 2, id: `part-${i}`, text: `Part ${i}` });
		parts.push(`## Part ${i}`, `Some prose for part ${i}, with \`code\`.`);
	}
	return { text: `${parts.join('\n\n')}\n`, headings };
};

bench(
	'search: the text of a page markdown() did not compile (linear)',
	async ({ page, fresh }) => {
		const text = fresh.of(page.text);
		const sections = await page_sections(
			{ source: async () => text, meta: { headings: page.headings } },
			null
		);
		return search.prose_of(sections).length;
	},
	{
		setup: () => ({ page: sectioned(SIZE / 4), fresh: new Fresh() }),
		scale: (ctx, k) => ({ page: sectioned((SIZE / 4) * k), fresh: ctx.fresh })
	}
);

const FRONTMATTER = Object.fromEntries(
	Array.from({ length: 12 }, (_, i) => [`key${i}`, `value ${i}`])
);
const FRONTED_PAGE = `<script context="module">export const metadata = ${JSON.stringify(FRONTMATTER)};</script>\n<p>a</p>`;

bench('page metadata: a page with frontmatter gets one metadata export', () =>
	markdown_index.with_metadata(FRONTED_PAGE, FRONTMATTER, FRONTMATTER, { key0: '"written"' })
		.length);

bench('search: the display text of a data-only entry, its code, links and marks taken out', () =>
	search.data_text(
		'Run `a < b` in a [guide](/docs/guide), with ![a chart](/c.png) and **bold** `x<y` text.'
	).length);

bench(
	'highlight(): a fence in a language with no grammar renders plain and warns',
	async ({ fresh }) => (await highlight(fresh.of('let a = 1;'), 'no-such-language', {})).length,
	{ setup: () => warmed({}, { fresh: new Fresh() }) }
);

const TWOSLASH_PACKAGE = '@twinkleplop/twoslash';

bench('twoslash load: a load error is walked to its cause and read as a missing package', () => {
	const missing = Object.assign(
		new Error(`Cannot find package '${TWOSLASH_PACKAGE}' imported from /app/x.js`),
		{ code: 'ERR_MODULE_NOT_FOUND' }
	);
	const thrown = new Error('load failed', {
		cause: new Error('import failed', { cause: missing })
	});
	const cause = first_cause(thrown);
	return (
		Number(highlight_private.not_installed(cause, TWOSLASH_PACKAGE)) +
		Number(highlight_private.not_installed(new Error('a syntax error'), TWOSLASH_PACKAGE))
	);
});

const MARKED_SOURCE = `${dedent`
	a+++b+++c
	+++ d
`}\n`;

bench('code.meta: the diff and inline marker parsers, built and run on one fence', () => {
	const fence = { lang: 'ts', raw_meta: '', meta: {}, source: MARKED_SOURCE };
	const inline = inline_markers({ classes: { add: 'add', remove: 'remove' } });
	return Object.keys(inline(diff_markers()(fence)).meta).length;
});

const KEPT_READS = [import.meta.filename, import.meta.filename.replace('steps', 'markdown')];

bench(
	'kept compile: the files a kept compile read are unchanged since',
	({ stamps }) => Number(markdown_index.unchanged(KEPT_READS, stamps)),
	{ setup: () => ({ stamps: markdown_index.stamps_of(KEPT_READS) }) }
);

const LINE_MAP = [0, 0, 1, 1, 1, 2];

bench('line maps: a written line and one past the end, mapped to the source lines they came from', () =>
	mapped_line(LINE_MAP, 3) + mapped_line(LINE_MAP, LINE_MAP.length + 4));
