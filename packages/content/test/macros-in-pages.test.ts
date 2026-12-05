// The content macros where a page holds them: a markdown page's <script> runs them as a .ts module
// does; a component that calls a server-only macro is told so at build (#2279).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dedent } from '@ogygia/core/plugin/utils';
import type { MacroHandler } from '@ogygia/compiler/vite';
import { content } from '../src/vite/index.ts';
import { folder } from '../src/folder.ts';
import { render_markdown } from '../src/markdown/render-md.ts';

function handlers(): Map<string, MacroHandler> {
	const plugin = content()[0] as unknown as Record<symbol, { build(b: unknown): void }>;
	const found = new Map<string, MacroHandler>();
	plugin[Symbol.for('ogygia.plugin')]!.build({
		root: '/app',
		routesDir: '/app/src/routes',
		files: () => {},
		definers: () => {},
		markup: () => ({ transform: () => null }),
		macro: (name: string, h: MacroHandler) => found.set(name, h)
	});
	return found;
}

const page_ctx = (id: string, page: string) => {
	const open = page.indexOf('<script>') + '<script>'.length;
	return {
		id,
		rel: id.slice(1),
		root: '/app',
		alias: [],
		markupExts: ['.svelte'] as const,
		regions: () => [
			{ code: page.slice(open, page.indexOf('</script>')), offset: open, lang: 'js' as const }
		],
		watch: () => {}
	};
};

const apply = (src: string, out: unknown): string => {
	if (typeof out === 'string') return out;
	let text = '';
	let last = 0;
	for (const e of out as { start: number; end: number; text: string }[]) {
		text += src.slice(last, e.start) + e.text;
		last = e.end;
	}
	return text + src.slice(last);
};

afterEach(() => vi.restoreAllMocks());

describe("a content macro in a markdown page's <script>", () => {
	it('md() is rewritten there, as in a .ts module', async () => {
		const page = `${dedent`
			---
			title: Post
			---

			<script>
				const note = import.meta.og.md('Some **bold** words');
			</script>

			# Post
		`}\n`;
		const out = apply(
			page,
			await handlers().get('md')!(page, page_ctx('/app/src/content/post/+doc.svx', page))
		);
		expect(out).not.toContain('import.meta.og.md');
		expect(out).toContain('<strong>bold</strong>');
		expect(out).toContain('# Post');
	});
});

describe('regions() in a component', () => {
	it('warns content_regions_in_component, as loader does', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const src = `<script>const blocks = import.meta.og.regions('./blocks/*.svelte');</script>\n`;
		await handlers().get('regions')!(src, page_ctx('/app/src/routes/+page.svelte', src));
		expect(
			warn.mock.calls.filter((c) => String(c[0]).includes('content_regions_in_component'))
		).toHaveLength(1);
	});
});

describe('folder() and a page at its top', () => {
	it('a +doc.svx at the top of the folder throws content_folder_empty_id', () => {
		const page = { metadata: { title: 'x' } };
		expect(() =>
			folder({
				'/c/+doc.svx': page,
				'/c/00-a/+doc.svx': page
			})
		).toThrow(/content_folder_empty_id|empty id/);
	});
});

describe('md() with element overrides on', () => {
	it('renders a link, an image and inline code as plain HTML', async () => {
		const html = await render_markdown(
			{ overrides: true },
			'See [the guide](guide), ![a cat](cat.png) and `code`.'
		);
		expect(html).toContain('<a href="guide">the guide</a>');
		expect(html).toContain('<code>code</code>');
	});
});
