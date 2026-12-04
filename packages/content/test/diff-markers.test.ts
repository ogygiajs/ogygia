import { describe, it, expect, expectTypeOf } from 'vitest';
import type { HighlightConfig } from 'mdsvex/highlight';
import { render_snippet } from '../src/markdown/snippet.ts';
import { diff_markers } from '../src/markdown/markers.ts';
import { infostring } from '../src/markdown/code.ts';
import { dedent } from '@ogygia/core/plugin/utils';

const OPTS = { code: { meta: [infostring(), diff_markers()] } };
const AT = { file: '/app/src/x.ts', line: 1, column: 0 };
const highlight = async (code: string, lang: string) =>
	(await render_snippet(OPTS, code, lang, '', AT)).html;

describe('diff_markers', () => {
	it('strips the markers and classes the lines', async () => {
		const html = await highlight(
			dedent`
				let a = 1;
				--- export let count;
				+++ let { count } = $props();
				a++;
			`,
			'js'
		);
		expect(html).not.toContain('+++');
		expect(html).not.toContain('---');
		expect(html).toContain('"l diff-add"');
		expect(html).toContain('"l diff-del"');
		expect(html).toMatch(/class="twinkleplop[^"]* has-diff-del has-diff-add/);
		// the stripped source is what was tokenized — the removed line's code is present, marker-free
		expect(html).toContain('export');
		expect(html).toContain('$props');
	});

	it('is inert on a fence with no markers', async () => {
		const html = await highlight('let a = 1;\na++;', 'js');
		expect(html).not.toContain('diff-');
	});

	it('a bare marker marks an added/removed EMPTY line', async () => {
		const html = await highlight(
			dedent`
			let a;
			+++
		`,
			'js'
		);
		expect(html).toContain('"l diff-add"');
		expect(html).not.toContain('+++');
	});

	it('leaves marker-like code alone: no space, no dialect', async () => {
		const html = await highlight('let x = i+++j;\n---x;', 'js');
		// `---x;` has no space after the marker — not the dialect (it's real minus-minus-minus code)
		expect(html).not.toContain('diff-');
	});

	it('skips languages where a leading --- is real syntax (yaml)', async () => {
		const html = await highlight(
			dedent`
			---
			title: hi
			---
		`,
			'yaml'
		);
		expect(html).not.toContain('diff-');
		// the separators survive untouched
		expect(html.match(/---/g)!.length).toBeGreaterThanOrEqual(2);
	});

	it('marks each variant of a fence on its own lines (a meta parser, read where each variant highlights)', async () => {
		const html = await highlight('let a;\n+++ let b;', 'ts');
		expect(html).toMatch(/<span class="l diff-add">/);
		expect(html.match(/<span class="l/g)!.length).toBe(2);
	});

	it("a fence's marks reach that fence only: the next fence, after one that failed, has none", async () => {
		expect(await highlight('+++ let a;\n+++ let b;', 'ts')).toContain('diff-add');
		await expect(
			render_snippet(OPTS, '+++ let a;', 'ts', '{9}', AT).then((r) => r.html)
		).rejects.toMatchObject({ code: 'content_markdown_compile_failed' });
		const after = await highlight('let c;\nlet d;', 'ts');
		expect(after).not.toContain('diff-');
	});

	it('a highlighter renders a fence synchronously, so the marks it reads in parse_meta are that fence’s', () => {
		expectTypeOf<ReturnType<HighlightConfig['block']>>().not.toExtend<Promise<unknown>>();
	});
});
