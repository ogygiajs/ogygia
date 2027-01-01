import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dedent } from '@ogygia/core/plugin/utils';
import { content, preprocess } from '@ogygia/content/vite';
import { expandApi } from '../api-ref/expand-api.ts';
import { code_of, hook } from '../vite-hooks.ts';
import { docs_content } from './docs-content.ts';
import { pairs } from './pairs.ts';
import { WrittenPages } from './written.ts';

const FILE = '/app/src/content/docs/guide/written/+doc.svx';

const PAGE = dedent`
	# Guide

	## Setup

	### First

	See [the start](/docs/start).

	\`\`\`ts
	first();
	\`\`\`

	### Second

	Then [the end](/docs/end).

	\`\`\`ts
	second();
	\`\`\`
`;

const HEADING_ID_RE = (text: string) => new RegExp(`<h3 id="([^"]+)"[^>]*>${text}<`);
const CODE_ID_RE = (code: string) =>
	new RegExp(`<pre[^>]*\\bid="([^"]+)"[^>]*>(?:(?!</pre>)[\\s\\S])*${code}`);
const LINK_LINE_RE = (href: string) => new RegExp(`"href":"${href}","text":"[^"]*","line":(\\d+)`);

async function compiled_page(): Promise<string> {
	const written = new WrittenPages();
	const docs = [expandApi(written), pairs(written), written.plugin()];
	const [, ...vite] = content(docs_content);
	const plugins = [...docs, ...vite];
	for (const plugin of plugins)
		if (plugin.configResolved) await hook(plugin, 'configResolved')({ plugins });
	let code = PAGE;
	for (const plugin of plugins)
		if (plugin.transform) code = code_of(await hook(plugin, 'transform')(code, FILE)) ?? code;
	const [group] = preprocess();
	const out = await group?.markup?.({ content: code, filename: FILE });
	assert.ok(out);
	return out.code;
}

test('a code block pairs() moves keeps the id of the heading it was written under, and a link names the line it was written on', async () => {
	const html = await compiled_page();
	const first = HEADING_ID_RE('First').exec(html)?.[1];
	const second = HEADING_ID_RE('Second').exec(html)?.[1];
	assert.ok(first && second);
	assert.match(CODE_ID_RE('first').exec(html)?.[1] ?? '', new RegExp(`^${first}-code-`));
	assert.match(CODE_ID_RE('second').exec(html)?.[1] ?? '', new RegExp(`^${second}-code-`));
	assert.equal(LINK_LINE_RE('/docs/start').exec(html)?.[1], '7');
	assert.equal(LINK_LINE_RE('/docs/end').exec(html)?.[1], '15');
});

test('two pages whose rewritten text is the same keep their own line maps', () => {
	const written = new WrittenPages();
	const a = written.rewrite('/app/src/content/docs/a/+doc.svx', 'x\n');
	a.generate(
		`${dedent`
			p
			q
		`}\n`,
		0
	);
	const text = written.keep('/app/src/content/docs/a/+doc.svx', a);
	const b = written.rewrite('/app/src/content/docs/b/+doc.svx', text);
	b.copy(0, text.length);
	written.keep('/app/src/content/docs/b/+doc.svx', b);
	const at = (page: string) =>
		[1, 2].map((line) => written.lines(`/app/src/content/docs/${page}/+doc.svx`, text)?.at(line));
	assert.deepEqual(at('a'), [
		[1, 1],
		[1, 2]
	]);
	assert.deepEqual(at('b'), [
		[1, 0],
		[2, 0]
	]);
});
