/**
 * `> MODULE: svelte/motion` / `> TYPES: Configuration#Config`: svelte.dev's reference-page codegen
 * directives, as a Vite pre-transform that writes the reference in place of the directive, as
 * markdown, before the markdown compiles. The headings and fences it writes are read like
 * hand-written ones (outline, anchors, code ids, the link audit). The markdown comes from the
 * INSTALLED packages' own `.d.ts` (see type-docs.ts).
 */
import { compile, type ParsePlugin } from 'mdsvex/compile';
import type { Plugin } from 'vite';
import { is_script_request } from '@ogygia/compiler';
import { render_module, render_types } from './type-docs.ts';

const DIRECTIVE = /^(MODULE|TYPES):\s*(.+)\s*$/;
const MARKDOWN_RE = /\.(svx|md)$/;
const CRLF_G = /\r\n/g;
const BRACE_G = /[{}]/g;

type Span = readonly [start: number, end: number, text: string];

/** The spans of `md` that mdsvex parses as nodes of these types, each with its text as read. */
function spans(md: string, types: readonly string[]): Span[] {
	const found: Span[] = [];
	const plugin: ParsePlugin = { name: 'type-docs spans' };
	for (const type of types)
		plugin[type] = {
			parse: (node, ctx) => () => {
				const at = node.position;
				if (at?.end) found.push([at.start.offset, at.end.offset, ctx.text(node)]);
			}
		};
	compile(md, { highlight: false, parse_plugins: [plugin], frontmatter: { parse: () => ({}) } });
	return found.sort((a, b) => a[0] - b[0]);
}

const entity = (b: string) => (b === '{' ? '&#123;' : '&#125;');

/** Generated markdown that compiles as written: a brace outside code is a character, not a Svelte
 *  expression. */
function brace_safe(md: string): string {
	let out = '';
	let at = 0;
	for (const [start, end] of spans(md, ['code_span', 'code_fence'])) {
		if (start < at) continue;
		out += md.slice(at, start).replace(BRACE_G, entity) + md.slice(start, end);
		at = end;
	}
	return out + md.slice(at).replace(BRACE_G, entity);
}

/** The Vite plugin: list it before `content()`. */
export function expandTypes(): Plugin {
	return {
		name: 'svelte-dev-expand-types',
		enforce: 'pre',
		async transform(code, id) {
			if (!MARKDOWN_RE.test(id.split('?')[0]!) || !is_script_request(id)) return null;
			if (!code.includes('MODULE:') && !code.includes('TYPES:')) return null;
			const md = code.replace(CRLF_G, '\n');
			const quotes = spans(md, ['block_quote']).flatMap(([start, end, text]) => {
				const m = DIRECTIVE.exec(text.trim());
				return m ? [{ start, end, kind: m[1] as 'MODULE' | 'TYPES', arg: m[2]!.trim() }] : [];
			});
			if (!quotes.length) return null;
			let out = '';
			let at = 0;
			for (const q of quotes) {
				const gen = q.kind === 'MODULE' ? await render_module(q.arg) : await render_types(q.arg);
				if (gen == null)
					this.warn(
						`type-docs: nothing generated for "> ${q.kind}: ${q.arg}", the directive is left out`
					);
				out += md.slice(at, q.start) + (gen == null ? '' : brace_safe(gen));
				at = q.end;
			}
			return { code: out + md.slice(at), map: null };
		}
	};
}
