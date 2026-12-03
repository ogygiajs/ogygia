import { describe, it, expect } from 'vitest';
import { render_snippet } from '../src/markdown/snippet.ts';
import { inline_markers, type InlineMarkerOptions } from '../src/markdown/inline-markers.ts';
import { infostring } from '../src/markdown/code.ts';
import { dedent } from '@ogygia/core/plugin/utils';
import { warm_highlighter } from './_highlight-warm.ts';

// ─────────────────────────────────────────────────────────────────────────────
// The `+++added+++` / `---removed---` INLINE dialect (svelte.dev's span-level marks),
// upstreamed from the svelte-dev stress-test app.
// ─────────────────────────────────────────────────────────────────────────────

warm_highlighter({}, 'js');

const highlight = async (code: string, lang: string, options: InlineMarkerOptions = {}) =>
	(await render_snippet({ code: { meta: [infostring(), inline_markers(options)] } }, code, lang))
		.html;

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
		expect(html.match(/---/g)!.length).toBeGreaterThanOrEqual(2);
	});

	it('an unpaired marker is left as-is', async () => {
		const html = await highlight('let a = +++b;', 'js');
		expect(html).toContain('+++');
		expect(html).not.toContain('og-mark');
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
		const opens = html.match(/og-mark og-mark-add/g) ?? [];
		expect(opens.length).toBeGreaterThanOrEqual(2);
		for (const line of html.split('\n')) {
			const open = (line.match(/<span/g) ?? []).length;
			const close = (line.match(/<\/span>/g) ?? []).length;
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
