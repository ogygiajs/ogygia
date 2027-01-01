import { describe, expect, it } from 'vitest';
import { compile } from 'svelte/compiler';
import { dedent } from '@ogygia/core/plugin/utils';
import { ogygiaPreprocess } from '../src/markdown/index.ts';
import { compiled } from './_compile.ts';
import { render_markdown } from '../src/markdown/render-md.ts';

let n = 0;
const render = async (src: string, tags?: string[]): Promise<string> => {
	const pp = ogygiaPreprocess({ overrides: tags ? { tags } : true });
	return compiled(pp, { content: src, filename: `/x/overrides-${n++}.md` });
};

const metadata_of = (code: string): Record<string, unknown> => {
	const m = /export const metadata = (\{.*?\});/s.exec(code);
	if (!m) throw new Error('no metadata export found');
	return JSON.parse(m[1]!) as Record<string, unknown>;
};

describe('element overrides keep what a heading and a link read', () => {
	it('a heading with inline code keeps its id, outline text and permalink label with overrides on', async () => {
		const code = await render('## Use `site()` here');
		expect(code).toContain('id="use-site-here"');
		expect(metadata_of(code).headings).toEqual([
			{ depth: 2, id: 'use-site-here', text: 'Use site() here' }
		]);
		expect(code).toContain('aria-label="Permalink to “Use site() here”"');
	});

	it('a link with inline code keeps its text in metadata.links with overrides on', async () => {
		const code = await render('[call `site()`](/api)');
		expect(metadata_of(code).links).toEqual([{ href: '/api', text: 'call site()', line: 1 }]);
	});

	it('the inline code itself still renders through the slot', async () => {
		const code = await render('## Use `site()` here');
		expect(code).toMatch(/<Og__Slot tag="code">site\(\)<\/Og__Slot>/);
		expect(() => compile(code, { generate: 'server', filename: 'a.svelte' })).not.toThrow();
	});
});

describe('every element markdown writes can be overridden', () => {
	it('a table, its head, body, rows and cells each render through the slot, aligned as written', async () => {
		const code = await render(
			dedent`
				| a | b |
				|:-|-:|
				| 1 | *2* |
				| 3 | 4 |
			`,
			['table', 'thead', 'tbody', 'tr', 'th', 'td']
		);
		for (const tag of ['table', 'thead', 'tbody', 'tr', 'th', 'td'])
			expect(code).toContain(`<Og__Slot tag="${tag}"`);
		expect(code).toContain('<Og__Slot tag="th" align="left">a</Og__Slot>');
		expect(code).toContain('<Og__Slot tag="td" align="right"><strong>2</strong></Og__Slot>');
		expect(code.match(/tag="tbody"/g)).toHaveLength(1);
		expect(() => compile(code, { generate: 'server', filename: 'a.svelte' })).not.toThrow();
	});

	it('one table part overridden leaves the rest of the table as plain elements', async () => {
		const table = dedent`
			| a |
			|-|
			| 1 |
		`;
		const code = await render(table, ['td']);
		expect(code).toMatch(/<table>\s*<thead>\s*<tr>\s*<th>a<\/th>/);
		expect(code).toContain('<Og__Slot tag="td">1</Og__Slot>');
		expect(() => compile(code, { generate: 'server', filename: 'a.svelte' })).not.toThrow();
	});

	it('a rule and a line break render through the slot', async () => {
		const page = dedent`
			a\\
			b

			---
		`;
		const code = await render(page, ['hr', 'br']);
		expect(code).toContain('<Og__Slot tag="br"');
		expect(code).toContain('<Og__Slot tag="hr"');
		expect(() => compile(code, { generate: 'server', filename: 'a.svelte' })).not.toThrow();
	});

	it("a task item's checkbox renders through the slot, checked as written", async () => {
		const list = dedent`
			- [x] done
			- [ ] todo
		`;
		const code = await render(list, ['input']);
		expect(code).toContain('<Og__Slot tag="input" type="checkbox" checked disabled');
		expect(code).toContain('<Og__Slot tag="input" type="checkbox" disabled');
		expect(() => compile(code, { generate: 'server', filename: 'a.svelte' })).not.toThrow();
	});

	it('an overridden task item keeps its checkbox', async () => {
		const code = await render('- [x] done\n', ['li']);
		expect(code).toMatch(/<Og__Slot tag="li">\s*<Og__Slot tag="input" type="checkbox" checked/);
	});

	it("a code block's pre renders through the slot, highlighted as before", async () => {
		const fence = dedent`
			\`\`\`ts
			let a = 1;
			\`\`\`
		`;
		const code = await render(fence, ['pre']);
		expect(code).toMatch(/<Og__Slot tag="pre"[^>]*class="twinkleplop/);
		expect(code).not.toMatch(/<pre[\s>]/);
		expect(() => compile(code, { generate: 'server', filename: 'a.svelte' })).not.toThrow();
	});
});

describe('a slotted element keeps the URL an author wrote as text', () => {
	it('braces in a link or image URL stay literal through the slot and run nothing', async () => {
		const code = await render('[x](/u{evil()}) ![a](/i{c}.png)');
		expect(code).toContain('<Og__Slot tag="a" href="/u&#123;evil()&#125;">x</Og__Slot>');
		expect(code).toContain('src="/i&#123;c&#125;.png"');
		expect(code).not.toMatch(/(href|src)="[^"]*\{/);
		expect(() => compile(code, { generate: 'server', filename: 'a.svelte' })).not.toThrow();
	});
});

describe("a link's or image's title and alt are inert text, the same on every path", () => {
	const paths: [string, (src: string) => Promise<string>][] = [
		[
			'a page',
			(src) => compiled(ogygiaPreprocess(), { content: src, filename: `/x/plain-${n++}.md` })
		],
		['a page with overrides', (src) => render(src)],
		['md()', (src) => render_markdown(null, src)]
	];
	for (const [path, out] of paths) {
		it(`braces in a title run nothing on ${path}`, async () => {
			const code = await out('[x](/f "t {y}") ![i](/i.png "u {z}")');
			expect(code).toContain('title="t &#123;y&#125;"');
			expect(code).toContain('title="u &#123;z&#125;"');
			expect(code).not.toMatch(/title="[^"]*\{/);
		});

		it(`an entity written in an alt or a title shows as its character on ${path}`, async () => {
			const code = await out('![a &copy; b {c}](/i.png "t &copy; &amp; u") [x](/f "v &copy;")');
			expect(code).toContain('alt="a &copy; b &#123;c&#125;"');
			expect(code).toContain('title="t &copy; &amp; u"');
			expect(code).toContain('title="v &copy;"');
		});

		it(`an entity written in a link URL is escaped once on ${path}`, async () => {
			const code = await out('[x](/a?b=1&amp;c=2)');
			expect(code).toContain('href="/a?b=1&amp;c=2"');
		});
	}
});
