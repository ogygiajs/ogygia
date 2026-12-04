import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dedent } from '@ogygia/core/plugin/utils';
import { content, preprocess, type ContentOptions } from '@ogygia/content/vite';
import { expandApi } from '../api-ref/expand-api.ts';
import { code_of, hook } from '../vite-hooks.ts';
import { docs_content } from './docs-content.ts';
import { pairs } from './pairs.ts';
import { WrittenPages } from './written.ts';

const docs_passes_of = (written: WrittenPages) => [expandApi(written), pairs(written)];

const FILE = '/app/src/content/playground/guides/01-page/+doc.svx';
const ID = `${FILE}?og_preset=playground`;
const PAIR_RE = /og-pair/;
const TABLE_TAB_RE = /<table tabindex/;
const TABLE_WAIVER_RE = /a11y_no_noninteractive_tabindex -->\s*<table/;
const DIRECTIVE_RE = /MODULE: @ogygia\/content/;

const PAGE = dedent`
	---
	title: A playground page
	---

	# Hello

	words

	\`\`\`ts
	const a = 1;
	\`\`\`

	| a | b |
	| - | - |
	| 1 | 2 |

	> MODULE: @ogygia/content
`;

async function render(options: ContentOptions, docs_passes: boolean): Promise<string> {
	const [, ...vite] = content(options);
	let code = PAGE;
	if (docs_passes)
		for (const plugin of docs_passes_of(new WrittenPages()))
			code = code_of(await hook(plugin, 'transform')(code, ID)) ?? code;
	for (const plugin of vite)
		if (plugin.transform) code = code_of(await hook(plugin, 'transform')(code, ID)) ?? code;
	const [group] = preprocess();
	const out = await group?.markup?.({ content: code, filename: FILE });
	assert.ok(out);
	return out.code;
}

test('a playground page renders as its preset alone renders it: no docs pairs, tables or API reference', async () => {
	const site = await render(docs_content, true);
	assert.ok(!PAIR_RE.test(site), 'the page is not cut into pairs');
	assert.ok(!TABLE_TAB_RE.test(site), 'its table takes no tab stop');
	assert.ok(!TABLE_WAIVER_RE.test(site), 'its table has no waiver');
	assert.ok(DIRECTIVE_RE.test(site), 'its directive stays as written');
	const playground = docs_content.presets?.playground;
	assert.ok(playground);
	assert.equal(site, await render({ markdown: {}, presets: { playground } }, false));
});
