// The search index splits a page into sections where the markdown parser found its headings, never
// where a line merely looks like one (#2281). A page is compiled through the real markdown pipeline;
// its source is split by the heading lines the compile carries, and every section keeps its own
// anchor and text.
import { describe, expect, it } from 'vitest';
import { dedent } from '@ogygia/core/plugin/utils';
import { ogygiaPreprocess, type MarkdownOptions } from '../src/markdown/index.ts';
import { split_sections } from '../src/site/search.ts';
import type { Heading } from '../src/index.ts';
import { heading_lines } from '../src/heading-lines.ts';
import { warm_shiki } from './_shiki-warm.ts';

warm_shiki();

const METADATA_RE = /export const metadata = (\{.*?\});/s;
const LINES_RE = /export const __ogygia_heading_lines = (\[[^\]]*\]);/;

/** The page compiled as `/x/page.svx`, then split as the search index splits it: [anchor, text]. */
async function sections(source: string, options?: MarkdownOptions) {
	const out = await ogygiaPreprocess(options).markup?.({
		content: source,
		filename: '/x/page.svx'
	});
	const code = (out as { code: string }).code;
	const { headings } = JSON.parse(METADATA_RE.exec(code)![1]) as { headings: Heading[] };
	const lines = LINES_RE.exec(code);
	if (lines) heading_lines.set(headings, JSON.parse(lines[1]));
	return split_sections(source, headings).map((c) => [c.heading?.id ?? null, c.text]);
}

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

	it('a heading line inside a code fence, an HTML block or a script starts no section', async () => {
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

				~~~
				## Tilde fenced
				~~~

				<div>
				## In html
				</div>

				## Rss

				Feed text.
			`)
		).toEqual([
			[null, 'Lead'],
			['raw', 'The sample: In html'],
			['rss', 'Feed text.']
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
});
