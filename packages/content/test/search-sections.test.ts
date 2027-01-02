import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CompilerSession } from 'mdsvex/compile';
import { dedent } from '@ogygia/core/plugin/utils';
import { BuildCache, __set_build_cache_root } from '@ogygia/compiler';
import { ogygiaPreprocess, type MarkdownOptions } from '../src/markdown/index.ts';
import { markdown } from '../src/formats.ts';
import { split_sections, strip_prose } from '../src/site/search.ts';
import type { PageSection } from '../src/markdown/sections.ts';
import { sections_of } from './_sections.ts';
import { compiled } from './_compile.ts';
import type { Heading } from '../src/index.ts';

const METADATA_RE = /export const metadata = (\{.*?\});/s;
const SECTIONS_INLINE_RE = /export const __ogygia_sections = \(\) => Promise\.resolve\(\[/;
const SECTIONS_IMPORT_RE = /__ogygia_sections = \(\) => import\(/;
const SECTIONS_FILE_RE = /__ogygia_sections = \(\) => import\(("[^"]+")\)/;
const SECTIONS_LAZY_RE =
	/export const __ogygia_sections = \(\) => import\("[^"]+\.json"\)\.then\(\(m\) => m\.default\);/;

async function compile(source: string, options?: MarkdownOptions, filename = '/x/page.svx') {
	return compiled(ogygiaPreprocess(options), { content: source, filename });
}

function module_of(code: string, source: () => Promise<string>) {
	return {
		default: () => null,
		metadata: JSON.parse(METADATA_RE.exec(code)![1]!) as Record<string, unknown>,
		__ogygia_source: source,
		__ogygia_sections: async () => sections_of(code, '/x/page.svx')
	};
}

const rows = (chunks: PageSection[]) => chunks.map((c) => [c.heading?.id ?? null, c.text]);

/** The page compiled as `/x/page.svx`, then split as the search index splits it: [anchor, text]. */
async function sections(source: string, options?: MarkdownOptions) {
	const code = await compile(source, options);
	const entry = await markdown({ './page.svx': module_of(code, async () => source) }).get('page');
	return rows(await split_sections(entry!));
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe('a page is parsed once', () => {
	const PAGE_ONCE = dedent`
		Lead.

		## Setup

		Run it.
	`;

	it('a compiled page is parsed once by its compile, and its sections come from that parse', async () => {
		const parse = vi.spyOn(CompilerSession.prototype, 'parse');
		const code = await compile(PAGE_ONCE, undefined, '/x/once.svx');
		expect(parse).toHaveBeenCalledTimes(1);
		const read = vi.fn(async () => PAGE_ONCE);
		const entry = await markdown({ './page.svx': module_of(code, read) }).get('page');
		expect(rows(await split_sections(entry!))).toEqual([
			[null, 'Lead.'],
			['setup', 'Run it.']
		]);
		expect(await strip_prose(entry!)).toBe('Lead. Setup Run it.');
		expect(parse).toHaveBeenCalledTimes(1);
		expect(read).not.toHaveBeenCalled();
	});

	it('a page module carries no sections: it imports them only when search asks', async () => {
		const code = await compile(PAGE_ONCE, undefined, '/x/lazy.svx');
		expect(code).toMatch(SECTIONS_LAZY_RE);
		expect(code).not.toContain('"text":"Run it."');
	});

	it('search loads the sections of a page only when it reads the page', async () => {
		const code = await compile(PAGE_ONCE, undefined, '/x/on-read.svx');
		const load = vi.fn(async () => sections_of(code, '/x/page.svx'));
		const mod = { ...module_of(code, async () => PAGE_ONCE), __ogygia_sections: load };
		const entry = await markdown({ './page.svx': mod }).get('page');
		expect(load).not.toHaveBeenCalled();
		expect(rows(await split_sections(entry!))).toEqual([
			[null, 'Lead.'],
			['setup', 'Run it.']
		]);
		expect(load).toHaveBeenCalledTimes(1);
	});

	it('a page module whose sections loader gives no list of sections, or a section whose heading is not a heading, fails with content_search_sections_invalid, naming the page', async () => {
		const code = await compile(PAGE_ONCE, undefined, '/x/invalid.svx');
		for (const given of [
			{ text: 'x' },
			[{ heading: null }],
			null,
			[{ heading: 'x', text: 'y' }],
			[{ heading: { depth: 5, id: 'x', text: 'x' }, text: 'y' }],
			[{ heading: { depth: 2, id: 1, text: 'x' }, text: 'y' }]
		]) {
			const mod = {
				...module_of(code, async () => PAGE_ONCE),
				__ogygia_sections: async () => given
			};
			const entry = await markdown({ './page.svx': mod }).get('page');
			await expect(split_sections(entry!)).rejects.toThrow(
				expect.objectContaining({
					code: 'content_search_sections_invalid',
					message: expect.stringContaining('page')
				})
			);
		}
	});

	it('with no build cache, a page module holds its sections inline and search reads them', async () => {
		const root = path.dirname(new BuildCache('probe').dir()!);
		__set_build_cache_root(null);
		try {
			const code = await compile(`${PAGE_ONCE}\n${Math.random()}\n`, undefined, '/x/inline.svx');
			expect(code).toMatch(SECTIONS_INLINE_RE);
			expect(code).not.toMatch(SECTIONS_IMPORT_RE);
			const entry = await markdown({ './page.svx': module_of(code, async () => '') }).get('page');
			expect(rows(await split_sections(entry!))).toEqual([
				[null, 'Lead.'],
				['setup', expect.stringContaining('Run it.')]
			]);
		} finally {
			__set_build_cache_root(root);
		}
	});

	it('a sections file the build cache cannot write leaves the sections inline, never an import of a file that is not there', async () => {
		const root = path.dirname(new BuildCache('probe').dir()!);
		const locked = fs.mkdtempSync(path.join(root, 'locked-'));
		fs.mkdirSync(path.join(locked, 'sections'), { mode: 0o555 });
		__set_build_cache_root(locked);
		try {
			const code = await compile(`${PAGE_ONCE}\n${Math.random()}\n`, undefined, '/x/locked.svx');
			expect(code).toMatch(SECTIONS_INLINE_RE);
			expect(code).not.toMatch(SECTIONS_IMPORT_RE);
		} finally {
			__set_build_cache_root(root);
			fs.chmodSync(path.join(locked, 'sections'), 0o755);
			fs.rmSync(locked, { recursive: true, force: true });
		}
	});

	it('a kept compile whose sections file is gone compiles again and writes it back', async () => {
		const file = (code: string) =>
			path.resolve('/x', JSON.parse(SECTIONS_FILE_RE.exec(code)![1]!) as string);
		const pp = ogygiaPreprocess();
		const page = { content: `${PAGE_ONCE}\n${Math.random()}\n`, filename: '/x/gone.svx' };
		const first = await compiled(pp, page);
		fs.rmSync(file(first));
		const again = await compiled(pp, page);
		expect(again).toBe(first);
		expect(fs.existsSync(file(again))).toBe(true);
	});

	it('a source the compile did not read is parsed once, and once only for the same text', async () => {
		const parse = vi.spyOn(CompilerSession.prototype, 'parse');
		const text = dedent`
			${PAGE_ONCE}

			Once more.
		`;
		const page = {
			source: async () => text,
			meta: { headings: [{ depth: 2, id: 'setup', text: 'Setup' }] }
		};
		expect(rows(await split_sections(page))).toEqual([
			[null, 'Lead.'],
			['setup', 'Run it. Once more.']
		]);
		await strip_prose(page);
		expect(parse).toHaveBeenCalledTimes(1);
	});

	it('a `meta.headings` entry that is not a heading is skipped, the real ones still split', async () => {
		const page = {
			source: async () => PAGE_ONCE,
			meta: {
				headings: [
					'setup',
					{ depth: 2, text: 'No id' },
					{ depth: 7, id: 'deep', text: 'Deep' },
					{ depth: 2, id: 'setup', text: 'Setup' }
				]
			}
		};
		expect(rows(await split_sections(page))).toEqual([
			[null, 'Lead.'],
			['setup', 'Run it.']
		]);
	});

	it('a page with no source has no sections', async () => {
		expect(await split_sections({ meta: { headings: [] } })).toEqual([]);
		expect(await strip_prose({})).toBe('');
	});
});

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
			[null, 'Lead'],
			['alpha', 'Alpha text a'],
			['beta', 'Beta text b'],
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
			[null, 'Lead TIP'],
			['in-tip', 'Tip text. Details WARNING'],
			['deep', 'Deep text.'],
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
	const split = async (source: string, hs = headings()) =>
		rows(await split_sections({ source: async () => source, meta: { headings: hs } }));

	it('a source with CRLF line ends splits at its headings', async () => {
		expect(
			await split('Lead.\r\n\r\n## Setup\r\n\r\nRun it.\r\n\r\n## Usage\r\n\r\nUse it.\r\n')
		).toEqual([
			[null, 'Lead.'],
			['setup', 'Run it.'],
			['usage', 'Use it.']
		]);
	});

	it('a source with lone CR line ends splits at its headings', async () => {
		expect(await split('Lead.\r\r## Setup\r\rRun it.\r\r## Usage\r\rUse it.\r')).toEqual([
			[null, 'Lead.'],
			['setup', 'Run it.'],
			['usage', 'Use it.']
		]);
	});

	it('a heading the source does not have keeps its section, and the others keep theirs', async () => {
		const hs: Heading[] = [
			{ depth: 2, id: 'setup', text: 'Setup' },
			{ depth: 2, id: 'gone', text: 'Gone' },
			{ depth: 2, id: 'usage', text: 'Usage' }
		];
		expect(await split(PAGE, hs)).toEqual([
			[null, 'Lead.'],
			['setup', 'Run it.'],
			['gone', ''],
			['usage', 'Use it.']
		]);
	});

	it('two collected headings with one text pair with two headings in the source, never one twice', async () => {
		const hs: Heading[] = [
			{ depth: 2, id: 'setup', text: 'Setup' },
			{ depth: 2, id: 'setup-1', text: 'Setup' },
			{ depth: 2, id: 'usage', text: 'Usage' }
		];
		expect(await split(PAGE, hs)).toEqual([
			[null, 'Lead.'],
			['setup', 'Run it.'],
			['setup-1', ''],
			['usage', 'Use it.']
		]);
	});

	it('a source heading the collected headings skip does not take a later twin, so the headings between keep their text', async () => {
		const hs: Heading[] = [
			{ depth: 2, id: 'setup', text: 'Setup' },
			{ depth: 2, id: 'notes', text: 'Notes' }
		];
		expect(
			await split(
				dedent`
					Lead.

					## Notes

					Aside.

					## Setup

					Run it.

					## Notes

					Later.
				`,
				hs
			)
		).toEqual([
			[null, 'Lead. Notes Aside.'],
			['setup', 'Run it.'],
			['notes', 'Later.']
		]);
	});

	it('an explicit `{#id}` pairs a heading whose text the id does not spell', async () => {
		const hs: Heading[] = [{ depth: 2, id: 'start', text: 'Getting started' }];
		expect(
			await split(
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
			[null, 'Lead Mind this Tip text.'],
			['install', 'Install text. Details More.'],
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
	const A: Heading[] = [{ depth: 2, id: 'a', text: 'A' }];

	const page_of = (text: string) => ({ source: async () => text, meta: { headings: A } });

	it('a page mdsvex refuses fails with content_search_page_refused, saying why', async () => {
		const page = dedent`
			a[^1]

			## A

			y
		`;
		await expect(split_sections(page_of(page))).rejects.toThrow(
			expect.objectContaining({
				code: 'content_search_page_refused',
				message: expect.stringContaining('[^1] has no definition')
			})
		);
	});

	it('a :::name directive, which only the page compile has a component for, is read through', async () => {
		const page = dedent`
			:::tip
			x
			:::

			## A

			y
		`;
		expect((await split_sections(page_of(page))).at(-1)).toEqual({
			heading: A[0],
			text: 'y'
		});
	});
});
