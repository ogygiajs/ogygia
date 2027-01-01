import { afterEach, describe, expect, it, vi } from 'vitest';
import { highlight } from '../src/markdown/highlight.ts';
import { render_snippet } from '../src/markdown/snippet.ts';
import { infostring } from '../src/markdown/code.ts';
import { inline_markers } from '../src/markdown/markers.ts';
import { dedent } from '@ogygia/core/plugin/utils';

const TWOSLASH = { highlight: { twoslash: true } } as const;
const AT = { file: '/app/src/x.ts', line: 1, column: 0 };
const CODE = 'const a = 1;\nconst b = a * 2;';

const warned = () =>
	warn.mock.calls
		.map((c) => c.join(' '))
		.filter((s) => s.includes('meta_prop_ignored') && s.includes('twoslash'));
const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
afterEach(() => warn.mockClear());

describe('a twoslash fence that carries markers', () => {
	it('a plain twoslash fence keeps its hovers, with no warning', async () => {
		const html = await highlight(CODE, 'ts', TWOSLASH, 'twoslash');
		expect(html).toContain('twoslash-hover');
		expect(warned()).toEqual([]);
	}, 60_000);

	it('a line highlight shows, the fence renders without twoslash, and a coded warning says why', async () => {
		const html = await highlight(CODE, 'ts', TWOSLASH, '{2} twoslash');
		expect(html).toMatch(/<span class="l highlight">.*const.*b/);
		expect(html).not.toContain('twoslash-hover');
		expect(warned()).toHaveLength(1);
		expect(warned()[0]).toContain('content_markdown_warning');
	}, 60_000);

	it('line numbers show', async () => {
		const html = await highlight(CODE, 'ts', TWOSLASH, 'showLineNumbers twoslash');
		expect(html).toContain('class="ln"');
		expect(warned()).toHaveLength(1);
	}, 60_000);

	it('an annotation is read, not left in the code', async () => {
		const html = await highlight(`${CODE} // [!hl]`, 'ts', TWOSLASH, 'twoslash');
		expect(html).not.toContain('[!hl]');
		expect(html).toMatch(/<span class="l highlight">/);
		expect(warned()).toHaveLength(1);
	}, 60_000);

	it('a `[!` that is no marker keeps twoslash', async () => {
		const html = await highlight(`const s = '[!x';`, 'ts', TWOSLASH, 'twoslash');
		expect(html).toContain('twoslash-hover');
		expect(warned()).toEqual([]);
	}, 60_000);

	it('an inline +++mark+++ keeps its class', async () => {
		const { html } = await render_snippet(
			{ ...TWOSLASH, code: { meta: [infostring(), inline_markers()] } },
			'const a = +++1+++;',
			'ts',
			'twoslash',
			AT
		);
		expect(html).toContain('og-mark-add');
		expect(html).not.toContain('+++');
		expect(warned()).toHaveLength(1);
	}, 60_000);

	it("twoslash's ---cut--- is a directive, not a +++ / --- mark: the code above it is hidden", async () => {
		for (const cut of ['---cut---', '---cut-before---'])
			for (const meta of [[infostring(), inline_markers()], [infostring()]]) {
				const { html } = await render_snippet(
					{ ...TWOSLASH, code: { meta } },
					dedent`
						const hidden = 1;
						// ${cut}
						const shown = hidden;
					`,
					'ts',
					'twoslash',
					AT
				);
				expect(html).toContain('twoslash-hover');
				expect(html).toContain('shown');
				expect(html).not.toContain('const hidden');
				expect(html).not.toContain('og-mark');
			}
		expect(warned()).toEqual([]);
	}, 60_000);

	it('a title or caption is no marker: the fence keeps its hovers, and only the title leaves the meta', async () => {
		for (const meta of ['[app.ts] twoslash', 'title="app.ts" twoslash']) {
			const { html } = await render_snippet(TWOSLASH, CODE, 'ts', meta, AT);
			expect(html).toContain('twoslash-hover');
			expect(html).toContain('data-file="app.ts"');
		}
		const { html } = await render_snippet(
			TWOSLASH,
			CODE,
			'ts',
			'[app.ts] caption="One line" twoslash',
			AT
		);
		expect(html).toContain('twoslash-hover');
		expect(html).toContain('One line');
		expect(warned()).toEqual([]);
	}, 60_000);

	it.fails('https://github.com/pngwn/twinkleplop/issues/193: a twoslash fence keeps its hovers with its line highlight and its [!hl] annotation (when this passes, delete highlight.ts meta_markers and the plain render one_variant makes to find a `[!` annotation)', async () => {
		const lined = await highlight(CODE, 'ts', TWOSLASH, '{2} twoslash');
		expect(lined).toContain('twoslash-hover');
		expect(lined).toMatch(/<span class="l highlight">/);
		const annotated = await highlight(`${CODE} // [!hl]`, 'ts', TWOSLASH, 'twoslash');
		expect(annotated).toContain('twoslash-hover');
		expect(annotated).toMatch(/<span class="l highlight">/);
	}, 60_000);
});
