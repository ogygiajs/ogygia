import { describe, it, expect } from 'vitest';
import { render_snippet } from '../src/markdown/snippet.ts';
import { inline_markers, type InlineMarkerOptions } from '../src/markdown/markers.ts';
import { infostring } from '../src/markdown/code.ts';
import { dedent } from '@ogygia/core/plugin/utils';

const AT = { file: '/app/src/x.ts', line: 1, column: 0 };
const DASHES_G = /---/g;
const ADD_MARK_G = /og-mark og-mark-add/g;
const SPAN_OPEN_G = /<span/g;
const SPAN_CLOSE_G = /<\/span>/g;
const highlight = async (code: string, lang: string, options: InlineMarkerOptions = {}) =>
	(
		await render_snippet(
			{ code: { meta: [infostring(), inline_markers(options)] } },
			code,
			lang,
			'',
			AT
		)
	).html;

describe('inline_markers', () => {
	it('wraps an added span, strips the delimiters', async () => {
		const html = await highlight('let +++count+++ = 0;', 'js');
		expect(html).toContain('og-mark-add');
		expect(html).not.toContain('+++');
		expect(html).toContain('count');
	}, 30_000);

	it('wraps a removed span and keeps its content visible', async () => {
		const html = await highlight('let ---old--- fresh = 1;', 'js');
		expect(html).toContain('og-mark-remove');
		expect(html).not.toContain('---');
		expect(html).toContain('old');
	});

	it('a --- alone on its line is never a marker (frontmatter / hr shown in a fence)', async () => {
		const html = await highlight(
			dedent`
			---
			title: hi
			---
		`,
			'js'
		);
		expect(html).not.toContain('og-mark');
		expect(html.match(DASHES_G)!.length).toBeGreaterThanOrEqual(2);
	});

	it('an unpaired marker is left as-is', async () => {
		const html = await highlight('let a = +++b;', 'js');
		expect(html).toContain('+++');
		expect(html).not.toContain('og-mark');
	});

	it('a marker pairs only with its neighbour: in +++a---b+++ no pair forms', async () => {
		const html = await highlight('let s = "+++a---b+++";', 'js');
		expect(html).not.toContain('og-mark');
		expect(html).toContain('+++a---b+++');
	});

	it('skips markdown-family fences — a docs page showing the syntax renders it literally', async () => {
		const html = await highlight('let +++count+++ = 0;', 'md');
		expect(html).not.toContain('og-mark');
		expect(html).toContain('+++');
	});

	it('custom classes replace the defaults (the svelte.dev skin)', async () => {
		const html = await highlight('let +++x+++;', 'js', {
			classes: { add: 'highlight add', remove: 'highlight remove' }
		});
		expect(html).toMatch(/class="(tok )?highlight add"/);
		expect(html).not.toContain('og-mark');
	});

	it('a multi-line highlight closes and reopens per line (spans cannot cross lines)', async () => {
		const html = await highlight('+++let a = 1;\nlet b = 2;+++', 'js');
		const opens = html.match(ADD_MARK_G) ?? [];
		expect(opens.length).toBeGreaterThanOrEqual(2);
		for (const line of html.split('\n')) {
			const open = (line.match(SPAN_OPEN_G) ?? []).length;
			const close = (line.match(SPAN_CLOSE_G) ?? []).length;
			expect(open).toBe(close);
		}
	});

	it('removed content is text: markup in it is escaped, never live HTML (#396)', async () => {
		const html = await highlight('---<a href="..." data-x="off">---', 'svelte');
		expect(html).toContain('og-mark-remove');
		expect(html).not.toContain('<a href');
		expect(html).toContain('&lt;');
	});

	it('removed content keeps a $ pattern as written (#396)', async () => {
		const html = await highlight('let x = ---"$\'" + "$&"--- 1;', 'js');
		expect(html).toContain('$');
		expect(html).toContain('&amp;');
		expect(html).not.toContain('---');
	});
});
