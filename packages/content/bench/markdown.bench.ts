// The markdown pipeline's own passes on docs-shaped pages (frontmatter, nested headings, prose
// with inline code and links, fences, code groups, callout containers): the frontmatter parser
// over a site's worth of pages, the tab-group and container rewrites, the heading collector (TOC
// ids, scoping, dedupe), the page parse, and the search index's section fold, split and excerpt.
//
// The pages are generated, not read from apps/docs: a docs edit must never move these counts.
// The full `ogygiaPreprocess` run (mdsvex, highlighted fences) reaches @ogygia/core's built
// compiler (`dist`), so it waits for Heisenbench's coverage run of a built tree.
import { bench } from '@bench/heisenbench/bench';
import { transform_containers } from '../src/markdown/containers.ts';
import { is_mapping, parseFrontmatter, parse_yaml } from '../src/markdown/frontmatter.ts';
import { compile, type TextSection } from 'mdsvex/compile';
import { document_plugin } from '../src/markdown/document.ts';
import { page_parse } from '../src/markdown/page-parse.ts';
import { fold_sections } from '../src/markdown/sections.ts';
import { transform_tabs } from '../src/markdown/tabs.ts';
import { excerpt_of } from '../src/site/search.ts';
import { split_sections } from '../src/site/search-sections.ts';
import type { Heading } from '../src/index.ts';

const F = '```';
const WORDS = [
	'region',
	'island',
	'hydrates',
	'the',
	'server',
	'renders',
	'once',
	'and',
	'a',
	'lake',
	'stays',
	'frozen',
	'while',
	'every',
	'hole',
	'streams',
	'its',
	'answer'
];

function sentence(i: number, words: number): string {
	let s = '';
	for (let w = 0; w < words; w++) s += (w ? ' ' : '') + WORDS[(i * 7 + w * 3) % WORDS.length];
	return `${s[0].toUpperCase() + s.slice(1)}.`;
}

/** One docs page: `sections` `##` sections, each with subsections, prose, a fence, and a group. */
function doc_page(n: number, sections: number): string {
	const lines = [
		'---',
		`title: Page ${n}: regions and islands`,
		`summary: ${sentence(n, 24)}`,
		`order: ${n}`,
		'draft: false',
		'tags: [regions, islands, "server render"]',
		'related:',
		`  - guide/page-${n + 1}`,
		`  - reference/api-${n}`,
		'meta:',
		'  author: docs',
		`  updated: 2026-09-${String((n % 28) + 1).padStart(2, '0')}`,
		'---',
		'',
		sentence(n, 30)
	];
	for (let s = 0; s < sections; s++) {
		lines.push(
			'',
			`## Section ${s}: \`wake\` and &lt;holes&gt;`,
			'',
			`${sentence(s, 40)} See [the guide](/guide/${s}) and \`maxAge\`.`
		);
		for (let sub = 0; sub < 3; sub++) {
			lines.push(
				'',
				`### Options ${sub}`,
				'',
				sentence(s + sub, 50),
				'',
				`#### Options ${sub}`,
				'',
				sentence(sub, 20)
			);
		}
		lines.push(
			'',
			`${F}ts`,
			`import Chart from './Chart.svelte' with { wake: 'visible' };`,
			`const n = ${s};`,
			F
		);
		if (s % 2 === 0) {
			lines.push(
				'',
				'::: code-group',
				`${F}bash [npm]`,
				'npm i ogygia',
				F,
				`${F}bash [pnpm]`,
				'pnpm add ogygia',
				F,
				':::'
			);
		} else {
			lines.push('', `::: warning A note on section ${s}`, sentence(s, 60), ':::');
		}
	}
	return `${lines.join('\n')}\n`;
}

/** A docs site: `count` pages of a few sections each (`k` times as many sections per page). */
const site = (count: number, k = 1): string[] =>
	Array.from({ length: count }, (_, i) => doc_page(i, (3 + (i % 4)) * k));

/** A long page and the `##` headings its collector would hand the section split. */
function sectioned(sections: number): { source: string; headings: Heading[] } {
	const source = doc_page(3, sections);
	const headings: Heading[] = [];
	for (const line of source.split('\n')) {
		if (line.startsWith('## '))
			headings.push({ depth: 2, id: line.slice(3).toLowerCase(), text: line.slice(3) });
	}
	return { source, headings };
}

/** A long page's plain-text sections, and the `##` headings its collector would hand the fold. */
function folded(sections: number): { sections: TextSection[]; headings: Heading[] } {
	const { source, headings } = sectioned(sections);
	return { sections: page_parse(source).sections, headings };
}

/** A docs site's pages as the search index reads them: one plain text per page, `k` times
 *  longer. */
const site_text = (count: number, k: number): string[] =>
	site(count, k).map((s) =>
		page_parse(s)
			.sections.map((x) => x.text)
			.join(' ')
	);

const DOCUMENT = {
	file: 'page.md',
	heading_ids: true,
	headings: { min: 2, max: 4 },
	anchors: true,
	code_ids: true,
	overrides: []
} as const;

bench(
	'frontmatter: a 120-page docs site',
	({ sources }) => {
		let keys = 0;
		for (const s of sources) keys += Object.keys(parseFrontmatter(s).data).length;
		return keys;
	},
	{ setup: () => ({ sources: site(120) }), scale: (_ctx, k) => ({ sources: site(120 * k) }) }
);

bench(
	'tabs and containers: the rewrite passes over a long page',
	({ source }) => transform_containers(transform_tabs(source).code).length,
	{
		setup: () => ({ source: doc_page(1, 20) }),
		scale: (_ctx, k) => ({ source: doc_page(1, 20 * k) })
	}
);

bench(
	'headings: the TOC of a long page, read in the parse',
	({ source }) => {
		const doc = document_plugin(source, DOCUMENT);
		compile(source, {
			highlight: false,
			parse_plugins: [doc.plugin],
			frontmatter: {
				parse: (fm: string) => {
					const data = parse_yaml(fm);
					return is_mapping(data) ? data : {};
				}
			}
		});
		return doc.facts.headings.length;
	},
	{
		setup: () => ({ source: doc_page(2, 20) }),
		scale: (_ctx, k) => ({ source: doc_page(2, 20 * k) })
	}
);

/** A run's own copy of the page: the parse cache keeps a page it has read, and a growth run must
 *  count the parse, not the cache. */
class Fresh {
	#round = 0;
	of(source: string): string {
		return `${source}\n${this.#round++}\n`;
	}
}

bench(
	'page parse: the plain text of a long page, by heading',
	({ source, fresh }) => page_parse(fresh.of(source)).sections.length,
	{
		setup: () => ({ source: doc_page(5, 20), fresh: new Fresh() }),
		scale: (ctx, k) => ({ source: doc_page(5, 20 * k), fresh: ctx.fresh })
	}
);

bench(
	'search: fold a long page into its collected sections',
	({ sections, headings }) => fold_sections(sections, headings).length,
	{ setup: () => folded(20), scale: (_ctx, k) => folded(20 * k) }
);

bench(
	'search: split a page markdown() did not compile, parsed once, into sections',
	async ({ source, headings, fresh }) => {
		const text = fresh.of(source);
		return (await split_sections({ source: async () => text, meta: { headings } })).length;
	},
	{
		setup: () => ({ ...sectioned(20), fresh: new Fresh() }),
		scale: (ctx, k) => ({ ...sectioned(20 * k), fresh: ctx.fresh })
	}
);

bench(
	'search: excerpt a docs site for a two-word query',
	({ texts }) => {
		let n = 0;
		for (const t of texts) n += excerpt_of(t, ['lake', 'frozen']).length;
		return n;
	},
	{
		setup: () => ({ texts: site_text(60, 1) }),
		scale: (_ctx, k) => ({ texts: site_text(60, k) })
	}
);
