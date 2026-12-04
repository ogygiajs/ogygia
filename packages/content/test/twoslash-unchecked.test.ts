import { afterEach, describe, expect, it, vi } from 'vitest';
import { highlight } from '../src/markdown/highlight.ts';

const CODE = 'let a = 1;';

const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
afterEach(() => warn.mockClear());
const warned = () =>
	warn.mock.calls
		.map((c) => c.join(' '))
		.filter((s) => s.includes('content_markdown_warning') && s.includes('twoslash'));

describe('a twoslash fence in a language no checker reads', () => {
	const cases: ReadonlyArray<[string, string, NonNullable<object>]> = [
		['bash', 'bash', { twoslash: true }],
		['css', 'css', { twoslash: { svelte: true } }],
		['svelte without { svelte: true }', 'svelte', { twoslash: true }],
		['a language no highlighter has', 'nope', { twoslash: true }],
		['ts with twoslash off', 'ts', {}]
	];
	for (const [name, lang, options] of cases) {
		it(`${name}: renders plain, with a coded warning that names markdown.highlight.twoslash`, async () => {
			const html = await highlight(CODE, lang, { highlight: options }, 'twoslash');
			expect(html).toContain('<pre');
			expect(html).not.toContain('twoslash-hover');
			expect(warned()).toHaveLength(1);
			expect(warned()[0]).toContain('markdown.highlight.twoslash');
		}, 60_000);
	}

	it('a language with a checker keeps it, with no warning', async () => {
		const html = await highlight(CODE, 'ts', { highlight: { twoslash: true } }, 'twoslash');
		expect(html).toContain('twoslash-hover');
		expect(warned()).toEqual([]);
	}, 60_000);
});
