/**
 * `> MODULE: @ogygia/content`: the docs' auto-generated API reference, as a Vite pre-transform that
 * writes the module's reference in place of the directive, as markdown, before the markdown
 * compiles. The headings and fences it writes are read like hand-written ones (outline, anchors,
 * code ids, the link audit). The markdown comes from the package's own rolled-up `dist/*.d.ts` (see
 * extract.ts). A change to that text re-keys the doc cache, and Vite watches the d.ts files each
 * page read, so a `build:lib` in dev recompiles the pages it touched.
 */
import { compile, type ParsePlugin } from 'mdsvex/compile';
import type { Plugin } from 'vite';
import { is_script_request } from '@ogygia/compiler';
import { extractModule } from './extract.ts';
import { renderModule } from './render.ts';

const DIRECTIVE = /^MODULE:\s*((?:ogygia|@ogygia\/[\w-]+)(?:\/[\w/-]+)?)\s*$/;
const MARKDOWN_RE = /\.(svx|md)$/;
const CRLF_G = /\r\n/g;
const BRACE_G = /[{}]/g;

type Span = readonly [start: number, end: number, text: string];

/** The spans of `md` that mdsvex parses as nodes of these types, each with its text as read. */
function spans(md: string, types: readonly string[]): Span[] {
	const found: Span[] = [];
	const plugin: ParsePlugin = { name: 'api-ref spans' };
	for (const type of types)
		plugin[type] = {
			parse: (node, ctx) => () => {
				const at = node.position;
				if (at?.end) found.push([at.start.offset, at.end.offset, ctx.text(node)]);
			}
		};
	compile(md, { highlight: false, parse_plugins: [plugin] });
	return found.sort((a, b) => a[0] - b[0]);
}

/** Generated markdown that compiles as written: a brace outside code is a character, not a Svelte
 *  expression. */
function brace_safe(md: string): string {
	let out = '';
	let at = 0;
	for (const [start, end] of spans(md, ['code_span', 'code_fence'])) {
		if (start < at) continue;
		out += md.slice(at, start).replace(BRACE_G, (b) => (b === '{' ? '&#123;' : '&#125;'));
		out += md.slice(start, end);
		at = end;
	}
	return out + md.slice(at).replace(BRACE_G, (b) => (b === '{' ? '&#123;' : '&#125;'));
}

/** The Vite plugin: list it before `content()`. */
export function expandApi(): Plugin {
	return {
		name: 'docs-expand-api',
		enforce: 'pre',
		async transform(code, id) {
			if (!MARKDOWN_RE.test(id.split('?')[0]!) || !is_script_request(id)) return null;
			if (!code.includes('MODULE:')) return null;
			const md = code.replace(CRLF_G, '\n');
			const quotes = spans(md, ['block_quote']).flatMap(([start, end, text]) => {
				const name = DIRECTIVE.exec(text.trim())?.[1];
				return name ? [{ start, end, name }] : [];
			});
			if (!quotes.length) return null;
			let out = '';
			let at = 0;
			for (const { start, end, name } of quotes) {
				const mod = await extractModule(name);
				for (const file of mod.files) this.addWatchFile(file);
				out += md.slice(at, start) + brace_safe(renderModule(mod));
				at = end;
			}
			return { code: out + md.slice(at), map: null };
		}
	};
}
