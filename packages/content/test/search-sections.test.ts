// The search index splits a page into sections where the markdown parser found its headings, never
// where a line merely looks like one (#2281). A page is compiled through the real markdown pipeline
// for its collected headings, then its source is split as the search index splits it, and every
// section keeps its own anchor and text.
import { describe, expect, it } from 'vitest';
import { dedent } from '@ogygia/core/plugin/utils';
import { ogygiaPreprocess, type MarkdownOptions } from '../src/markdown/index.ts';
import { split_sections } from '../src/site/search-sections.ts';
import type { Heading } from '../src/index.ts';

const METADATA_RE = /export const metadata = (\{.*?\});/s;

/** The page compiled as `/x/page.svx`, then split as the search index splits it: [anchor, text]. */
async function sections(source: string, options?: MarkdownOptions) {
	const out = await ogygiaPreprocess(options).markup?.({
		content: source,
		filename: '/x/page.svx'
	});
	const code = (out as { code: string }).code;
	const { headings } = JSON.parse(METADATA_RE.exec(code)![1]) as { headings: Heading[] };
	return split_sections(source, headings).map((c) => [c.heading?.id ?? null, c.text]);
}

describe('search sections in `:::` blocks (#2281)', () => {
	it('headings inside a `::: tabs` group each start their own section', async () => {
		expect(
			await sections(dedent`
				Lead

				::: tabs
				== One
				## Alpha
				Alpha text a
				== Two
				## Beta
				Beta text b
				:::

				## After

				After text.
			`)
		).toEqual([
			[null, 'Lead ::: tabs == One'],
			['alpha', 'Alpha text a == Two'],
			['beta', 'Beta text b :::'],
			['after', 'After text.']
		]);
	});

	it('a heading inside a `:::` container, and inside nested containers, starts its own section', async () => {
		expect(
			await sections(dedent`
				Lead

				::: tip
				## In tip
				Tip text.
				:::

				::: details
				::: warning
				## Deep
				Deep text.
				:::
				:::

				## After

				After text.
			`)
		).toEqual([
			[null, 'Lead ::: tip'],
			['in-tip', 'Tip text. ::: ::: details ::: warning'],
			['deep', 'Deep text. ::: :::'],
			['after', 'After text.']
		]);
	});
});

const PAGE = dedent`
	Lead.

	## Setup

	Run it.

	## Usage

	Use it.
`;

describe('split_sections on any source (#2281)', () => {
	const headings = (): Heading[] => [
		{ depth: 2, id: 'setup', text: 'Setup' },
		{ depth: 2, id: 'usage', text: 'Usage' }
	];
	const split = (source: string, hs = headings()) =>
		split_sections(source, hs).map((c) => [c.heading?.id ?? null, c.text]);

	it('a source with CRLF line ends splits at its headings', () => {
		expect(
			split('Lead.\r\n\r\n## Setup\r\n\r\nRun it.\r\n\r\n## Usage\r\n\r\nUse it.\r\n')
		).toEqual([
			[null, 'Lead.'],
			['setup', 'Run it.'],
			['usage', 'Use it.']
		]);
	});

	it('a source with lone CR line ends splits at its headings', () => {
		expect(split('Lead.\r\r## Setup\r\rRun it.\r\r## Usage\r\rUse it.\r')).toEqual([
			[null, 'Lead.'],
			['setup', 'Run it.'],
			['usage', 'Use it.']
		]);
	});

	it('a heading the source does not have keeps its section, and the others keep theirs', () => {
		const hs: Heading[] = [
			{ depth: 2, id: 'setup', text: 'Setup' },
			{ depth: 2, id: 'gone', text: 'Gone' },
			{ depth: 2, id: 'usage', text: 'Usage' }
		];
		expect(split(PAGE, hs)).toEqual([
			[null, 'Lead.'],
			['setup', 'Run it.'],
			['gone', ''],
			['usage', 'Use it.']
		]);
	});

	it('two collected headings with one text pair with two headings in the source, never one twice', () => {
		const hs: Heading[] = [
			{ depth: 2, id: 'setup', text: 'Setup' },
			{ depth: 2, id: 'setup-1', text: 'Setup' },
			{ depth: 2, id: 'usage', text: 'Usage' }
		];
		expect(split(PAGE, hs)).toEqual([
			[null, 'Lead.'],
			['setup', 'Run it.'],
			['setup-1', ''],
			['usage', 'Use it.']
		]);
	});

	it('an explicit `{#id}` pairs a heading whose text the id does not spell', () => {
		const hs: Heading[] = [{ depth: 2, id: 'start', text: 'Getting started' }];
		expect(
			split(
				dedent`
					Lead.

					## Getting started {#start}

					Go.
				`,
				hs
			)
		).toEqual([
			[null, 'Lead.'],
			['start', 'Go.']
		]);
	});
});

describe('search sections follow the parsed headings (#2281)', () => {
	it('a commented-out heading line starts no section', async () => {
		expect(
			await sections(dedent`
				Lead

				## A

				a text

				<!--
				## Old

				old text
				-->

				more a

				## B

				b text

				## C

				c text
			`)
		).toEqual([
			[null, 'Lead'],
			['a', 'a text more a'],
			['b', 'b text'],
			['c', 'c text']
		]);
	});

	it('a heading line inside a code fence or a script starts no section', async () => {
		expect(
			await sections(dedent`
				<script>
					const llms = \`
				## In a script
				\`;
				</script>

				Lead

				## Raw

				The sample:

				\`\`\`md
				## Getting started
				\`\`\`

				## Rss

				Feed text.
			`)
		).toEqual([
			[null, 'Lead'],
			['raw', 'The sample:'],
			['rss', 'Feed text.']
		]);
	});

	it('a heading line inside an HTML block is a heading, as mdsvex 1.x reads markdown in html', async () => {
		expect(
			await sections(dedent`
				Lead

				<div>
				## In html
				</div>

				Feed text.
			`)
		).toEqual([
			[null, 'Lead'],
			['in-html', 'Feed text.']
		]);
	});

	it('a heading at a depth the collector skips stays in its section', async () => {
		expect(
			await sections(
				dedent`
					Lead

					## Setup

					Setup text.

					### Detail

					Detail text.

					## Usage

					Usage text.
				`,
				{ headings: { maxDepth: 2 } }
			)
		).toEqual([
			[null, 'Lead'],
			['setup', 'Setup text. Detail Detail text.'],
			['usage', 'Usage text.']
		]);
	});

	it('a heading in a blockquote starts its own section, and the next one keeps its anchor', async () => {
		expect(
			await sections(dedent`
				Lead

				> ## Quoted
				> quoted text

				## Usage

				Usage text.
			`)
		).toEqual([
			[null, 'Lead'],
			['quoted', 'quoted text'],
			['usage', 'Usage text.']
		]);
	});

	it('a `:::` tab group and a container above a heading leave its section where the file has it', async () => {
		expect(
			await sections(dedent`
				Lead

				::: code-group
				\`\`\`sh [npm]
				npm i x
				\`\`\`
				\`\`\`sh [pnpm]
				pnpm add x
				\`\`\`
				:::

				::: tip
				Tip text.
				:::

				## Use

				Use text.
			`)
		).toEqual([
			[null, expect.stringContaining('Lead')],
			['use', 'Use text.']
		]);
	});

	it('frontmatter and `:::` containers above a heading leave its section where the file has it', async () => {
		expect(
			await sections(dedent`
				---
				title: T
				---

				Lead

				::: tip Mind this
				Tip text.
				:::

				## Install

				Install text.

				::: details
				More.
				:::

				## Use

				Use text.
			`)
		).toEqual([
			[null, 'Lead ::: tip Mind this Tip text. :::'],
			['install', 'Install text. ::: details More. :::'],
			['use', 'Use text.']
		]);
	});

	it('an indented heading line is a heading, as the page compiles it, and later anchors stay put', async () => {
		expect(
			await sections(dedent`
				Lead

				    ## Install

				    install text

				## Usage

				usage text

				## Install

				second install
			`)
		).toEqual([
			[null, 'Lead'],
			['install', 'install text'],
			['usage', 'usage text'],
			['install-1', 'second install']
		]);
	});

	it('a tab-indented heading inside a component starts its own section', async () => {
		expect(
			await sections(dedent`
				Lead

				<Tabs>
				<Tab>

					## Alpha

					Alpha text

				</Tab>
				</Tabs>

				## After

				After text
			`)
		).toEqual([
			[null, 'Lead'],
			['alpha', 'Alpha text'],
			['after', 'After text']
		]);
	});
});

describe('a page the search index cannot read', () => {
	const A: Heading[] = [{ depth: 2, id: 'a', text: 'A' } as Heading];

	it('a page mdsvex refuses fails with content_search_page_refused, saying why', () => {
		const page = dedent`
			a[^1]

			## A

			y
		`;
		expect(() => split_sections(page, A)).toThrow(
			expect.objectContaining({
				code: 'content_search_page_refused',
				message: expect.stringContaining('[^1] has no definition')
			})
		);
	});

	it('a :::name directive, which only the page compile has a component for, is read through', () => {
		const page = dedent`
			:::tip
			x
			:::

			## A

			y
		`;
		expect(split_sections(page, A).at(-1)).toEqual({
			heading: A[0],
			text: 'y'
		});
	});
});
