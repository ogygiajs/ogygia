// The DOM-free HTML passes over a rendered document: the head's link dedupe and runtime placement,
// the final assembly, a hole answer's URL rewrite, and the region-CSS scan. Per page or per hole, on
// a CMS document of a few hundred regions. (The region splitter and the reversible-transform marks:
// packages/rewrite/bench.)
import { bench } from '@bench/heisenbench/bench';
import { assemble, locate } from '../src/server/document-assembly.ts';
import { body_end, read_body, templates_open } from '../src/markup-walk.ts';
import {
	dedupe_head_links,
	HeadTags,
	page_declares_dev_hmr_script,
	page_declares_router_meta,
	page_declares_runtime_script,
	page_declares_speculation_rules,
	runtime_first
} from '../src/server/head-presence.ts';
import {
	add_inline_csp,
	EMPTY_REGION_SOURCE,
	with_inline_meta_csp
} from '../src/server/early-holes-csp.ts';
import { absolutize_hole_html } from '../src/server/hole-urls.ts';
import { hole_head } from '../src/server/hole-graph.ts';
import { island_graph_script } from '../src/server/document-tail.ts';
import { region_css_tags } from '../src/server/html-scan.ts';
import { markup_tokens, next_tag, read_head, read_tag, tags, text_of } from '../src/wire-markup.ts';
import {
	MarkupCursor,
	markup_text,
	OpenElements,
	SCRIPT_RUN,
	ScriptCut
} from '../src/markup-walk.ts';
import { attr_changes } from '../src/contract/markup-text.ts';
import { document, head, hole_answer } from './fixtures.ts';
import { attr, decode_text, html, trusted_html } from '../src/html.ts';
import { is_script_url } from '../src/script-url.ts';
import { merge_spans, noscript_marked, raw_tags } from '../src/runtime/noscript-text.ts';

const with_noscripts = (page: string): string =>
	page.replaceAll(
		'</ogygia-region>',
		'<noscript><img src="/px.gif" alt=""></noscript></ogygia-region>'
	);

/** each region also draws an svg icon (a title inside it), a formula in MathML with its source, and
 *  two svg that markup closes early (a `<font color>` and a `<p>` in them) */
const with_foreign = (page: string): string =>
	with_noscripts(page).replaceAll(
		'</ogygia-region>',
		'<svg viewBox="0 0 8 8"><title>icon</title><g><path d="M0 0h8v8z"/><circle r="1"/></g></svg><math><mi>x</mi><annotation-xml encoding="text/html"><b>x</b></annotation-xml></math><svg><g><font color="red">a</font></g></svg><svg><g><p>b</p></g></svg></ogygia-region>'
	);

bench(
	'head: dedupe repeated hints and sheets, then put the runtime first',
	({ h }) => runtime_first(dedupe_head_links(h), null).length,
	{
		setup: () => ({ h: head(40) }),
		scale: (_ctx, k) => ({ h: head(40 * k) })
	}
);

/** A head that holds each tag the presence checks look for: the router meta, a dev bridge and the
 *  page's own speculation rules (the runtime is head()'s own). */
const presence_head = (islands: number): string =>
	head(islands).replace(
		'<title>',
		'<meta name="ogygia-router" content="vt"><script type="module" data-ogygia-dev-hmr src="/@id/hmr.js"></script><script type="speculationrules">{}</script><title>'
	);

bench(
	'head: the presence checks (router meta, runtime, dev bridge, speculation rules)',
	({ h }) =>
		+page_declares_router_meta(h) +
		+page_declares_runtime_script(h) +
		+page_declares_dev_hmr_script(h) +
		+page_declares_speculation_rules(h),
	{
		setup: () => ({ h: presence_head(40) }),
		scale: (_ctx, k) => ({ h: presence_head(40 * k) })
	}
);

bench(
	"head: the page transform's head, one read (its end, the dedupe, the presence checks, the runtime placement)",
	({ html }) => {
		const read = read_head(html);
		const probe = new HeadTags(html.slice(0, read.end), read).deduped();
		const meta = probe.declares_router_meta();
		const runtime = probe.declares_runtime_script();
		return (
			probe.runtime_first(runtime ? null : '<script data-ogygia-runtime></script>', [], 'm1')
				.length + +meta
		);
	},
	{
		setup: () => ({ html: `${head(40)}<body><p>x</p></body>` }),
		scale: (_ctx, k) => ({ html: `${head(40 * k)}<body><p>x</p></body>` })
	}
);

bench(
	'body end: a page of about a megabyte with no template, read from the back',
	({ html }) => body_end(html),
	{
		setup: () => ({ html: document(1200) }),
		scale: (_ctx, k) => ({ html: document(1200 * k) })
	}
);

bench(
	'templates open: a streamed chunk of about a megabyte whose declarative shadow roots all close',
	({ html }) => templates_open(html, 0),
	{
		setup: () => ({
			html: document(1200).replaceAll(
				'<section',
				'<template shadowrootmode="open"><b></b></template><section'
			)
		}),
		scale: (_ctx, k) => ({
			html: document(1200 * k).replaceAll(
				'<section',
				'<template shadowrootmode="open"><b></b></template><section'
			)
		})
	}
);

bench(
	'body end: a document followed by a template left open with a </body> in it, walked to the real one',
	({ html }) => body_end(html),
	{
		setup: () => ({ html: `${document(300)}<template></body>` }),
		scale: (_ctx, k) => ({ html: `${document(300 * k)}<template></body>` })
	}
);

bench(
	'read body: the last chunk of a response, with a template after its body end that no next chunk needs walked',
	({ html }) => read_body(html, 0, false).end,
	{
		setup: () => ({ html: `${document(300)}<template>` }),
		scale: (_ctx, k) => ({ html: `${document(300 * k)}<template>` })
	}
);

bench(
	'assemble: inject the head and the tail into a document',
	({ html, h, tail }) => assemble(html, locate(html), h, '<meta name="x">', tail).length,
	{
		setup: () => {
			const html = document(300);
			return { html, h: head(40), tail: '<script type="application/json">{}</script>'.repeat(20) };
		}
	}
);

bench(
	'hole answer: absolutize entry, endpoint and CSS URLs',
	({ html, base }) => absolutize_hole_html(html, base).length,
	{
		setup: () => ({
			html: hole_answer(60),
			base: new URL('https://example.test/shop/__ogygia__/r?id=abc')
		}),
		scale: (ctx, k) => ({ html: hole_answer(60 * k), base: ctx.base })
	}
);

// (a hole render's head: its islands' graph script and their region CSS among the page's tags)
bench(
	'hole answer: the graph and CSS its head carries',
	({ h, base }) => hole_head(h, base).length,
	{
		setup: () => ({
			h:
				head(8) +
				island_graph_script(
					new Map([
						['./_app/immutable/a.js', ['./_app/immutable/c1.js', './_app/immutable/c2.js']]
					]),
					new Map([['./_app/immutable/a.js', './_app/immutable/a.123.js']])
				),
			base: new URL('https://example.test/shop/__ogygia__/r?id=abc')
		})
	}
);

bench('region CSS: the tags a held region carries forward', ({ h }) => region_css_tags(h).length, {
	setup: () => ({ h: head(40) })
});

// (what a held region's own render head holds: its nested regions' sheets, nothing else)
bench('region CSS: the tags of a region render’s head', ({ h }) => region_css_tags(h).length, {
	setup: () => ({ h: region_css_tags(head(8)) })
});

bench(
	'head: the early start’s hash into a policy meta',
	({ h }) => with_inline_meta_csp(h).length,
	{
		setup: () => ({
			h: head(40).replace(
				'<title>',
				`<meta http-equiv="content-security-policy" content="script-src 'self' 'nonce-abc'"><title>`
			)
		})
	}
);

bench(
	'head: no policy meta, so no hash pass (every page head)',
	({ h }) => with_inline_meta_csp(h, [EMPTY_REGION_SOURCE]).length,
	{ setup: () => ({ h: head(40) }) }
);

bench(
	'headers: no CSP header, so no hash pass (every HTML response)',
	({ h }) => {
		add_inline_csp(h, [EMPTY_REGION_SOURCE]);
		return h.has('content-security-policy');
	},
	{
		setup: () => ({ h: new Headers({ 'content-type': 'text/html', 'cache-control': 'no-store' }) })
	}
);

bench(
	'headers: a style-src policy gets the empty-region hash',
	({ h }) => {
		add_inline_csp(h, [EMPTY_REGION_SOURCE]);
		return h.get('content-security-policy')!.length;
	},
	{
		setup: () => ({
			h: new Headers({ 'content-type': 'text/html', 'content-security-policy': "style-src 'self'" })
		})
	}
);

bench(
	'tags: every region open tag of a document, attributes read',
	({ html }) => {
		let n = 0;
		for (const t of tags(html, 'ogygia-region')) n += t.attrs.size;
		return n;
	},
	{
		setup: () => ({ html: document(100) }),
		scale: (_ctx, k) => ({ html: document(100 * k) })
	}
);

// (document()'s title check: a head with none is read to its end)
// (the profiler's render diff cuts whole documents this way)
bench(
	'markup_tokens: a document cut into tags, comments and text',
	({ html }) => {
		let n = 0;
		markup_tokens(html, (kind) => {
			n += kind;
		});
		return n;
	},
	{
		setup: () => ({ html: document(100) }),
		scale: (_ctx, k) => ({ html: document(100 * k) })
	}
);

const FOREIGN_CARD = [
	'<div class="card"><svg viewBox="0 0 24 24"><title>Icon</title><g><path d="M0 0h24"/><foreignObject><p>label <b>x</b></p></foreignObject></g><style>.a{fill:red}</style></svg>',
	'<math><mi>x</mi><mo>=</mo><annotation-xml><svg><circle r="1"/></svg></annotation-xml></math>',
	'<svg><g><p>out</p></div>'
].join('');

bench(
	'MarkupCursor: cards of inline svg and math, each tag read with its space and how many elements are open',
	({ html }) => {
		let n = 0;
		const stack = new OpenElements();
		for (const at = new MarkupCursor(html, stack); at.next();)
			if (at.kind !== 0) n += stack.height + (at.space === false ? 0 : 1);
		return n;
	},
	{
		setup: () => ({ html: FOREIGN_CARD.repeat(50) }),
		scale: (_ctx, k) => ({ html: FOREIGN_CARD.repeat(50 * k) })
	}
);

const UNMATCHED = 40;
const svg_left_open = (n: number) =>
	`<x-card><svg>${'<g>'.repeat(n)}${'</x>'.repeat(n)}</svg></x-card>`;

bench(
	'MarkupCursor, adversarial: an svg of nested groups, then as many end tags that close nothing (linear)',
	({ html }) => {
		let n = 0;
		for (const at = new MarkupCursor(html); at.next();) if (at.space !== false) n++;
		return n;
	},
	{
		setup: () => ({ html: svg_left_open(UNMATCHED) }),
		scale: (_ctx, k) => ({ html: svg_left_open(UNMATCHED * k) })
	}
);

const REOPENED = 500;
const reopened = (n: number): string => `<x-card>${'<p><b>x</p>'.repeat(n)}</x-card>`;

bench(
	'MarkupCursor, adversarial: <p><b>x</p> again and again, each <b> cut by its </p> (linear)',
	({ html }) => {
		let n = 0;
		for (const at = new MarkupCursor(html); at.next();) if (at.kind === 2) n++;
		return n;
	},
	{
		setup: () => ({ html: reopened(REOPENED) }),
		scale: (_ctx, k) => ({ html: reopened(REOPENED * k) })
	}
);

/** One card of the element model's rules: implied closes (`li`, `dd`, `p` before a block), a table
 *  with implied row and body, a form inside a form, an svg and a math with CDATA at an integration
 *  point, and a `<b>` the browser opens again after `</p>` before an svg (unsure, then contested).
 *  Its twins: table parts in a `<template>`, and CDATA with a `<` where svg holds HTML. */
const MODEL_CARD = [
	'<x-card><ul><li>a<li>b</ul><dl><dt>t<dd>d<dt>u</dl>',
	'<p>lead<div>block</div><table><td>1<td>2<tr><th>h</table>',
	'<form><input><form><input></form>',
	'<svg><foreignObject><![CDATA[ a ]]><p>in</p></foreignObject><style>s{}</style><font color="red">f</font></svg>',
	'<math><mi><![CDATA[ x ]]></mi><annotation-xml encoding="text/html"><div>h</div></annotation-xml></math>',
	'<p><b>x</p><svg><![CDATA[<x-y>]]></svg></x-card>'
].join('');
const TEMPLATE_CARD =
	'<x-card><template><td>t</td></template><svg><style>s{}</style></svg></x-card>';
const CDATA_CARD = '<x-card><svg><foreignObject><![CDATA[ a < b ]]></foreignObject></svg></x-card>';
/** The select and form rules: a select walls off `<p>`, closes at `<input>` and `</select>` past a
 *  `<div>`, `<option>` and `<hr>` close the implied ends, a form the pointer keeps, a form in a
 *  table, and a `</form>` that takes its form out. */
const SELECT_CARD = [
	'<x-card><p><select><div></select><select><option><p>o<option>p<hr><select><input>',
	'<div><form><span>1</form>2</span></div><form>ignored<table><form></table><frame></x-card>'
].join('');
/** A `</b>` for a `<b>` the browser opened again, and an end tag only a `<search>` blocks. */
const REOPEN_CARD = '<x-card><p><b>x</p>y</b><x-a><search></x-a></search></x-a></x-card>';
/** Where the engines read apart: a comment after `</body>` with elements open, an end tag through a
 *  `<dialog>`, a form in a template's table, a second `<body>` with a mark, a marked `<i>` cut by
 *  `</p>`. */
const SPLIT_CARDS = [
	'<x-card><div>a</body><!--c-->b</x-card>',
	'<x-card><x-a><dialog>d</x-a></dialog></x-card>',
	'<x-card><template><table><form>f</form></table></template></x-card>',
	'<x-card><body og-h="2">b</x-card>',
	'<x-card><p><i og-h="3">i</p>j</x-card>',
	'<x-card><b og-h="4"><table>t</table></b></x-card>',
	'<x-card><template><x-y></x-y><tr og-h="5">r</tr></template><template><tr><td class="c">c</td></tr></template></x-card>',
	'<x-card><table><input type="hidden"><tr><td>c</td></tr></table><template><col><x-y></x-y><col></template></x-card>'
];
/** Links and a `<b>` the browser adopts away past a block: exactly where only the block sits above,
 *  unsure where a `<span>` does. */
const ADOPT_CARD =
	'<x-card><a>1<div>2<a>3</a></div><b>4<div>5</b>6</div><a>7<div><span>8</a>9</span></div></x-card>';
const CARDS = [
	MODEL_CARD,
	TEMPLATE_CARD,
	CDATA_CARD,
	SELECT_CARD,
	REOPEN_CARD,
	ADOPT_CARD,
	...SPLIT_CARDS
];
const model_cards = (n: number): string[] =>
	Array.from({ length: n }, (_, i) => CARDS[i % CARDS.length]);

bench(
	'OpenElements: cards of lists, tables, forms, selects, svg and math with CDATA, then unsure and contested markup, each read with what a tag would close',
	({ cards }) => {
		let n = 0;
		for (const html of cards) {
			const open = new OpenElements();
			for (const at = new MarkupCursor(html, open); at.next();) {
				if (at.kind === 2) n += open.innermost_special.length;
				if (at.kind !== 1) continue;
				n +=
					open.would_close('p') +
					open.would_close('td') +
					+open.foreign_open +
					+open.form +
					+open.opens_html('p', false);
				if (open.height !== 0) n += open.name_at(open.height - 1).length;
				if (at.contested) n++;
			}
		}
		return n;
	},
	{
		setup: () => ({ cards: model_cards(30) }),
		scale: (_ctx, k) => ({ cards: model_cards(30 * k) })
	}
);

// (the profiler's per-island read of what hydration changed: attributes only, or more)
bench(
	'attr_changes: two renders of a document that differ in one attribute per region',
	({ a, b }) => attr_changes(a, b)?.length,
	{
		setup: () => ({ a: document(100), b: document(100).replaceAll('wake="', 'wake="x') }),
		scale: (_ctx, k) => ({
			a: document(100 * k),
			b: document(100 * k).replaceAll('wake="', 'wake="x')
		})
	}
);

bench('next_tag: a title in a head that has none', ({ h }) => next_tag(h, 'title', 0) === null, {
	setup: () => ({ h: head(40).replace(/<title>.*?<\/title>/, '') })
});

bench('read_tag: one link tag of a head', ({ h, at }) => read_tag(h, at, at + 5)?.attrs.size, {
	setup: () => {
		const h = head(40);
		return { h, at: h.indexOf('<link') };
	}
});

bench(
	'text_of: a script element of a document',
	({ html, tag }) => text_of(html, tag, 'script')?.length,
	{
		setup: () => {
			const html = document(100);
			return { html, tag: tags(html, 'script').next().value! };
		}
	}
);

bench(
	'html: cards built from author text, escaped for where each value sits, and read back',
	({ rows }) => {
		let bytes = 0;
		for (const r of rows) {
			const card = html`<li${attr('id', r.id)} class="card"><a href="${r.href}">${r.title}</a>${trusted_html('<i>new</i>', 'a constant')}</li>`;
			bytes += String(card).length + decode_text(card.valueOf()).length;
		}
		return bytes;
	},
	{
		setup: () => ({ rows: cards(40) }),
		scale: (_ctx, k) => ({ rows: cards(40 * k) })
	}
);

bench(
	'script URLs: the links of a CMS page, paths, full URLs, mail and script, each one read',
	({ urls }) => {
		let n = 0;
		for (const u of urls) if (is_script_url(u)) n++;
		return n;
	},
	{
		setup: () => ({ urls: links(200) }),
		scale: (_ctx, k) => ({ urls: links(200 * k) })
	}
);

bench(
	'tags: every region start tag of a document, read past its scripts, styles and comments',
	({ html }) => {
		let n = 0;
		for (const t of tags(html, 'ogygia-region')) n += t.attrs.size;
		return n;
	},
	{
		setup: () => ({ html: document(300) }),
		scale: (_ctx, k) => ({ html: document(300 * k) })
	}
);

bench(
	'tags: the head links of a page with forty islands',
	({ h }) => {
		let n = 0;
		for (const t of tags(h, 'link')) n += t.end - t.start;
		return n;
	},
	{ setup: () => ({ h: head(40) }) }
);

/** `n` rows of author text, one in three full of the characters that need escaping. */
function cards(n: number): { id: string; href: string; title: string }[] {
	return Array.from({ length: n }, (_, i) =>
		i % 3 === 0
			? { id: `c"${i}<`, href: `/p?a=${i}&b="x"`, title: `Tom & Jerry <${i}> 'q'` }
			: { id: `c${i}`, href: `/p/${i}`, title: `Card ${i}` }
	);
}

/** `n` link values as a CMS page holds them: mostly paths and full URLs, some mail and phone, a few
 *  script URLs (one hidden behind a tab). */
function links(n: number): string[] {
	const kinds = [
		(i: number) => `/section/${i}/page`,
		(i: number) => `https://cdn.example.com/img/${i}.png`,
		(i: number) => `#part-${i}`,
		(i: number) => `mailto:team${i}@example.com`,
		(i: number) => `tel:+1555010${i % 10}`,
		(i: number) => `page-${i}.html`,
		(i: number) => `javascript:void(${i})`,
		(i: number) => ` java\tscript:x${i}`
	];
	return Array.from({ length: n }, (_, i) => kinds[i % kinds.length]!(i));
}

bench(
	'markup_text: the words of cards with svg and math, CDATA kept as words, foreign style and script dropped',
	({ html }) => markup_text(html).length,
	{
		setup: () => ({ html: MODEL_CARD.repeat(20) }),
		scale: (_ctx, k) => ({ html: MODEL_CARD.repeat(20 * k) })
	}
);

bench(
	'noscript: find each noscript in a page (a few hundred regions, one noscript per region)',
	({ h }) => raw_tags(h).length,
	{
		setup: () => ({ h: with_noscripts(document(40)) }),
		scale: (_ctx, k) => ({ h: with_noscripts(document(40 * k)) })
	}
);

const with_held_noscripts = (page: string): string =>
	with_noscripts(page)
		.replace(/<noscript>/g, '<template shadowrootmode="open"><noscript>')
		.replace(/<\/noscript>/g, '</noscript></template>');

bench(
	'noscript: mark each noscript and empty its text before a parse, half of them in declarative shadow roots (a few hundred regions)',
	({ h }) => noscript_marked(h, raw_tags(h), 'data-ogygia-noscript-text').length,
	{
		setup: () => ({ h: with_noscripts(document(20)) + with_held_noscripts(document(20)) }),
		scale: (_ctx, k) => ({
			h: with_noscripts(document(20 * k)) + with_held_noscripts(document(20 * k))
		})
	}
);

bench(
	'noscript: find each noscript in a page whose regions draw svg icons and MathML (a few hundred regions)',
	({ h }) => raw_tags(h).length,
	{
		setup: () => ({ h: with_foreign(document(40)) }),
		scale: (_ctx, k) => ({ h: with_foreign(document(40 * k)) })
	}
);

const SCRIPT_TEXT = ['a <!-- b', ' <script> c', ' </script> d', ' --> e ', '<!-->', ' f -'];

bench(
	'ScriptCut: where a script left open is cut, through escaped and double-escaped runs (linear)',
	({ html }) => {
		const cut = new ScriptCut(html, 8, html.length - SCRIPT_RUN);
		return cut.at + cut.state;
	},
	{
		setup: () => ({ html: `<script>${SCRIPT_TEXT.join('').repeat(40)}</scrip` }),
		scale: (_ctx, k) => ({ html: `<script>${SCRIPT_TEXT.join('').repeat(40 * k)}</scrip` })
	}
);

const ESCAPED_TAGS = 200;
const escaped_tags = (n: number): string =>
	`<script><!--${'<b'.repeat(n)}</script><noscript>x</noscript>`;
const escaped_runs = (n: number): string =>
	`<script><!--${'<script></script>'.repeat(n)}</script><noscript>x</noscript>`;

bench(
	'escaped script: the tag walk over a script after `<!--` with many tags and no `-->` (linear)',
	({ html }) => {
		let n = 0;
		for (const at = new MarkupCursor(html); at.next();) n++;
		return n;
	},
	{
		setup: () => ({ html: escaped_tags(ESCAPED_TAGS) }),
		scale: (_ctx, k) => ({ html: escaped_tags(ESCAPED_TAGS * k) })
	}
);

bench(
	'escaped script: the tag walk over a script after `<!--` with many double-escaped runs and no `-->` (linear)',
	({ html }) => {
		let n = 0;
		for (const at = new MarkupCursor(html); at.next();) n++;
		return n;
	},
	{
		setup: () => ({ html: escaped_runs(ESCAPED_TAGS) }),
		scale: (_ctx, k) => ({ html: escaped_runs(ESCAPED_TAGS * k) })
	}
);

bench(
	'escaped script: the noscript scan over a script after `<!--` with many tags and no `-->` (linear)',
	({ html }) => raw_tags(html).length,
	{
		setup: () => ({ html: escaped_tags(ESCAPED_TAGS) }),
		scale: (_ctx, k) => ({ html: escaped_tags(ESCAPED_TAGS * k) })
	}
);

bench(
	'escaped script: the noscript scan over a script after `<!--` with many double-escaped runs and no `-->` (linear)',
	({ html }) => raw_tags(html).length,
	{
		setup: () => ({ html: escaped_runs(ESCAPED_TAGS) }),
		scale: (_ctx, k) => ({ html: escaped_runs(ESCAPED_TAGS * k) })
	}
);

const OPEN_DEPTH = 500;
const unmatched_ends = (n: number): string =>
	`<noscript>x</noscript>${'<p>a'.repeat(n)}${'</div>'.repeat(n)}`;
const noscripts_deep = (n: number): string =>
	`${'<li>'.repeat(n)}${'<noscript>x</noscript>'.repeat(n)}`;
const foreign_unmatched = (n: number): string =>
	`<svg>${'<g>'.repeat(n)}${'</x>'.repeat(n)}</svg><noscript>x</noscript>`;

bench(
	'open stack: the noscript scan over many open elements, then as many end tags that close nothing (linear)',
	({ html }) => raw_tags(html).length,
	{
		setup: () => ({ html: unmatched_ends(OPEN_DEPTH) }),
		scale: (_ctx, k) => ({ html: unmatched_ends(OPEN_DEPTH * k) })
	}
);

bench(
	'open stack: the noscript scan over many open elements, then as many noscripts (linear)',
	({ html }) => raw_tags(html).length,
	{
		setup: () => ({ html: noscripts_deep(OPEN_DEPTH) }),
		scale: (_ctx, k) => ({ html: noscripts_deep(OPEN_DEPTH * k) })
	}
);

bench(
	'open stack: the noscript scan over many open svg groups, then as many end tags that close nothing (linear)',
	({ html }) => raw_tags(html).length,
	{
		setup: () => ({ html: foreign_unmatched(OPEN_DEPTH) }),
		scale: (_ctx, k) => ({ html: foreign_unmatched(OPEN_DEPTH * k) })
	}
);

const nested_foreign = (n: number) => {
	const html = `<svg>${'<noscript><svg><style><svg>'.repeat(n)}`;
	return {
		html,
		read: { markup: new Set([5]), raw: new Set<number>(), foreign: [15, html.length, 1] }
	};
};

bench(
	'nested svg: the noscript scan over svg, noscripts and styles nested deep, read as markup inside the svg the parse found (linear)',
	({ html, read }) => raw_tags(html, read).length,
	{
		setup: () => nested_foreign(OPEN_DEPTH),
		scale: (_ctx, k) => nested_foreign(OPEN_DEPTH * k)
	}
);

const wide_spans = (n: number) => {
	const spans: number[] = [];
	const fresh: number[] = [];
	for (let k = 0; k < n; k++) (k % 2 === 0 ? spans : fresh).push(k * 10, k * 10 + 5, 1);
	return { spans, fresh };
};

bench(
	'wide svg: the noscript scan joins the spans of a pass, one per <noscript> the parse put in svg, side by side, to the spans it holds (linear)',
	({ spans, fresh }) => merge_spans(spans, fresh).length,
	{
		setup: () => wide_spans(OPEN_DEPTH),
		scale: (_ctx, k) => wide_spans(OPEN_DEPTH * k)
	}
);

const annotated_math = (n: number) => {
	const html = `<math>${'<annotation-xml encoding="text/html"><noscript>x</noscript></annotation-xml><mi><mglyph></mglyph></mi>'.repeat(n)}`;
	return {
		html,
		read: { markup: new Set<number>(), raw: new Set<number>(), foreign: [6, html.length, 2] }
	};
};

bench(
	'annotated math: the noscript scan over math whose annotation-xml says it holds HTML, and mglyphs in mi, read inside the math the parse found (linear)',
	({ html, read }) => raw_tags(html, read).length,
	{
		setup: () => annotated_math(OPEN_DEPTH),
		scale: (_ctx, k) => annotated_math(OPEN_DEPTH * k)
	}
);
