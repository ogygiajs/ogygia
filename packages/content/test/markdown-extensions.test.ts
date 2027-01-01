import { afterAll, afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { __set_build_cache_root } from '@ogygia/compiler';
import type { NodeView } from 'mdsvex/compile';
import { ogygiaPreprocess } from '../src/markdown/index.ts';
import { compiled } from './_compile.ts';
import { dedent } from '@ogygia/core/plugin/utils';
import {
	EXTENSION_API,
	hold_markdown_extensions,
	markdown_extensions,
	type MarkdownExtension
} from '../src/markdown/extensions.ts';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'og-md-extensions-'));
__set_build_cache_root(tmp);
afterAll(() => {
	__set_build_cache_root(undefined);
	fs.rmSync(tmp, { recursive: true, force: true });
});
afterEach(() => hold_markdown_extensions([]));

function to_shout(node: NodeView): void {
	while (node.first_child) node.first_child.remove();
	for (const k of Object.keys(node.attrs)) delete node.attrs[k];
	node.type = 'html';
	node.attrs.tag = 'Shout';
	node.attrs.attributes = {};
}

function shout(salt = 'a'): MarkdownExtension {
	return {
		name: 'shout',
		cache_key: () => salt,
		parse: [{ name: 'shout', strong_emphasis: { parse: (node) => () => to_shout(node) } }],
		finish: (code) => ({
			code,
			lines: code.includes('<Shout') ? [`import Shout from './Shout.svelte';`] : [],
			dynamic: code.includes('<Shout')
		})
	};
}

const plugin = (ext: unknown, name = 'x') => ({ name, api: { [EXTENSION_API]: ext } });

async function compile(filename: string, content: string): Promise<string> {
	return compiled(ogygiaPreprocess({ region: true }), { content, filename });
}

describe('markdown extensions', () => {
	it('a plugin’s extension rewrites the body and adds its module lines', async () => {
		hold_markdown_extensions([plugin(shout())]);
		const code = await compile('/app/src/content/ext/a.md', 'Hello *there*.\n');
		expect(code).toContain('<Shout');
		expect(code).toContain(`import Shout from './Shout.svelte';`);
	});

	it('a body the extension made dynamic is not emitted as a static region', async () => {
		const plain = await compile('/app/src/content/ext/b.md', 'Hello there.\n');
		expect(plain).toContain('{@html');
		hold_markdown_extensions([plugin(shout())]);
		const code = await compile('/app/src/content/ext/b.md', 'Hello *there*.\n');
		expect(code).not.toContain('{@html');
	});

	it('a config that no longer lists the plugin drops its extension', async () => {
		hold_markdown_extensions([plugin(shout())]);
		expect(markdown_extensions().map((e) => e.name)).toEqual(['shout']);
		hold_markdown_extensions([{ name: 'other' }]);
		expect(markdown_extensions()).toEqual([]);
		const code = await compile('/app/src/content/ext/c.md', 'Hello *there*.\n');
		expect(code).not.toContain('<Shout');
	});

	it('the extension’s cache key is part of the document’s: a new key compiles again', async () => {
		let calls = 0;
		const counted = (salt: string): MarkdownExtension => {
			const ext = shout(salt);
			const finish = ext.finish!;
			return { ...ext, finish: (c, f, m) => (calls++, finish(c, f, m)) };
		};
		hold_markdown_extensions([plugin(counted('one'))]);
		await compile('/app/src/content/ext/d.md', 'Hello *there*.\n');
		await compile('/app/src/content/ext/d.md', 'Hello *there*.\n');
		expect(calls).toBe(1);
		hold_markdown_extensions([plugin(counted('two'))]);
		await compile('/app/src/content/ext/d.md', 'Hello *there*.\n');
		expect(calls).toBe(2);
	});

	it('a file the extension’s output reads, gone since the document was kept, compiles it again so the extension says so', async () => {
		const image = path.join(tmp, 'cover.png');
		fs.writeFileSync(image, 'png');
		const reads: MarkdownExtension = {
			name: 'reads',
			cache_key: () => 'r',
			finish: (code) => {
				if (!fs.existsSync(image)) throw new Error('image_not_found: cover.png');
				return { code, lines: [], dynamic: false, files: [image] };
			}
		};
		hold_markdown_extensions([plugin(reads)]);
		await compile('/app/src/content/ext/e.md', 'Hello.\n');
		fs.rmSync(image);
		await expect(compile('/app/src/content/ext/e.md', 'Hello.\n')).rejects.toThrow(
			/image_not_found/
		);
	});

	it('one preprocessor compiles with the extensions held now, not those of its first compile', async () => {
		const tag = (name: string): MarkdownExtension => ({
			name: 'tag',
			cache_key: () => name,
			parse: [
				{
					name: 'tag',
					paragraph: {
						parse: (node) => () => {
							node.append('text', ` ${name}`);
						}
					}
				}
			]
		});
		const pp = ogygiaPreprocess({ region: true });
		const run = async (filename: string) => compiled(pp, { content: 'Hello.\n', filename });
		hold_markdown_extensions([plugin(tag('First'))]);
		expect(await run('/app/src/content/ext/g.md')).toContain('First');
		hold_markdown_extensions([plugin(tag('Second'))]);
		const second = await run('/app/src/content/ext/h.md');
		expect(second).toContain('Second');
		expect(second).not.toContain('First');
	});

	it('two extension lists that read alike when joined are two documents', async () => {
		const tag = (name: string, key: string): MarkdownExtension => ({
			name,
			cache_key: () => key,
			parse: [
				{
					name,
					paragraph: {
						parse: (node) => () => {
							node.append('text', ` ${name}=${key}`);
						}
					}
				}
			]
		});
		hold_markdown_extensions([plugin(tag('one', 'x,two:y'))]);
		expect(await compile('/app/src/content/ext/i.md', 'Hello.\n')).toContain('one=x,two:y');
		hold_markdown_extensions([plugin(tag('one', 'x'), 'a'), plugin(tag('two', 'y'), 'b')]);
		const second = await compile('/app/src/content/ext/i.md', 'Hello.\n');
		expect(second).toContain('one=x');
		expect(second).not.toContain('one=x,two:y');
	});

	it('an offer content cannot read fails with a code, naming the plugin', () => {
		expect(() => hold_markdown_extensions([plugin({ name: 'half' }, 'vite-plugin-half')])).toThrow(
			/vite-plugin-half/
		);
	});
});

const MOVED_PAGE = `${dedent`
	## Top

	### A

	### B

	[x](/y)

	\`\`\`ts
	let a = 1;
	\`\`\`
`}\n`;

const MOVED_WRITTEN: readonly number[] = [0, 1, 2, 3, 4, 9, 10, 11, 12, 5, 6, 7, 8];

function moved(key: string): MarkdownExtension {
	return {
		name: 'moved',
		cache_key: () => 'moved',
		written: (source) =>
			source === MOVED_PAGE ? { key, at: (line) => [MOVED_WRITTEN[line] ?? line, 0] } : null
	};
}

const compile_plain = (filename: string, content: string) =>
	compiled(ogygiaPreprocess({}), { content, filename });

const LINK_LINE_RE = /"href":"\/y","text":"x","line":(\d+)/;
const CODE_ID_RE = /<pre[^>]*\bid="([^"]+)"/;

describe('a page an earlier transform rewrote', () => {
	it('a code block is scoped by the heading it was written under, and a link names the line it was written on', async () => {
		const plain = await compile_plain('/app/src/content/ext/moved-plain.md', MOVED_PAGE);
		expect(CODE_ID_RE.exec(plain)?.[1]).toMatch(/^top-b-code-/);
		expect(LINK_LINE_RE.exec(plain)?.[1]).toBe('7');
		hold_markdown_extensions([plugin(moved('1'))]);
		const code = await compile_plain('/app/src/content/ext/moved.md', MOVED_PAGE);
		expect(CODE_ID_RE.exec(code)?.[1]).toMatch(/^top-a-code-/);
		expect(LINK_LINE_RE.exec(code)?.[1]).toBe('11');
	});

	it('two extensions that both say where a page was written fail the build, naming both', async () => {
		hold_markdown_extensions([
			plugin(moved('1'), 'first-plugin'),
			plugin({ ...moved('2'), name: 'also-moved' }, 'second-plugin')
		]);
		await expect(
			compile_plain('/app/src/content/ext/moved-twice.md', MOVED_PAGE)
		).rejects.toMatchObject({
			code: 'content_markdown_written_twice',
			message: expect.stringMatching(/'moved'[\s\S]*'also-moved'|'also-moved'[\s\S]*'moved'/)
		});
	});

	it('where the text was written is part of the document’s cache key', async () => {
		hold_markdown_extensions([plugin(moved('1'))]);
		const first = await compile_plain('/app/src/content/ext/moved-key.md', MOVED_PAGE);
		expect(CODE_ID_RE.exec(first)?.[1]).toMatch(/^top-a-code-/);
		hold_markdown_extensions([
			plugin({ ...moved('2'), written: () => ({ key: '2', at: (line: number) => [line, 0] }) })
		]);
		const again = await compile_plain('/app/src/content/ext/moved-key.md', MOVED_PAGE);
		expect(CODE_ID_RE.exec(again)?.[1]).toMatch(/^top-b-code-/);
	});
});

describe('a page content rewrites itself before it parses', () => {
	it('a link after a callout and a code group names the line it was written on', async () => {
		const page = `${dedent`
			::: tip Note
			[a](/a)
			:::

			::: code-group
			\`\`\`bash [npm]
			npm i x
			\`\`\`
			\`\`\`bash [pnpm]
			pnpm add x
			\`\`\`
			:::

			[b](/b)
		`}\n`;
		const code = await compile_plain('/app/src/content/ext/callout.md', page);
		expect(/"href":"\/a","text":"a","line":(\d+)/.exec(code)?.[1]).toBe('2');
		expect(/"href":"\/b","text":"b","line":(\d+)/.exec(code)?.[1]).toBe('14');
	});

	it('a rewritten page with a callout scopes a moved code block by the heading written before it', async () => {
		const page = ['::: tip', 'x', ':::', '', MOVED_PAGE].join('\n');
		const shifted = [0, 1, 2, 3, 4, ...MOVED_WRITTEN.slice(1).map((l) => l + 4)];
		hold_markdown_extensions([
			plugin({
				name: 'moved',
				cache_key: () => 'moved',
				written: (source: string) =>
					source === page ? { key: 'c', at: (line: number) => [shifted[line] ?? line, 0] } : null
			})
		]);
		const code = await compile_plain('/app/src/content/ext/callout-moved.md', page);
		expect(CODE_ID_RE.exec(code)?.[1]).toMatch(/^top-a-code-/);
		expect(LINK_LINE_RE.exec(code)?.[1]).toBe('15');
	});
});
