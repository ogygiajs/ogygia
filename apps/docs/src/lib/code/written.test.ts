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
