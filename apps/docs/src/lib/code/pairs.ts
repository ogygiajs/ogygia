/**
 * Lays a docs page out as pairs: each `##` section's words on the left, its code examples beside
 * them on the right. A page with no top-level code example is left alone, and reads as one column.
 *
 * A Vite pre-transform, like `expandApi()`: it reads the page's top-level blocks from one mdsvex
 * parse and writes the page again, each section as a `section.og-pair` holding a `div.og-words` and
 * a `div.og-codes`, before the markdown compiles. mdsvex reads markdown inside an HTML block, so
 * what moves still compiles as markdown (heading ids, anchors, highlighted code). A fence nested in a
 * list, a callout or a component stays where it is, with its words. Component scripts and styles
 * stay at the top level, where Svelte needs them.
 */
import { compile, type NodeView, type ParsePlugin } from 'mdsvex/compile';
import type { Plugin } from 'vite';
import { is_script_request } from '@ogygia/compiler';
import { dedent } from '@ogygia/core/plugin/utils';

const MARKDOWN_RE = /\.(svx|md)$/;
const CRLF_G = /\r\n/g;
const OPEN_RE = /^:::\s*[A-Za-z]/;
const CLOSE_RE = /^:::\s*$/;
const TOP_TAGS: ReadonlySet<string> = new Set(['script', 'style']);

/** A live example that belongs beside the words: one self-closing component marked `pair`. */
const PAIRED_COMPONENT_RE = /^\s*<[A-Z][\w.]*\b[^>]*\spair\b[^>]*\/>\s*$/;

type Kind = 'top' | 'section' | 'example' | 'words';

/** One top-level block of the page, its text with the blank lines before it. */
type Block = { kind: Kind; text: string };

type Node = { type: string; tag: unknown; start: number; end: number; text: string };

/** The page's top-level nodes, in order, each with its source span. */
function nodes(md: string): Node[] {
	const found: Node[] = [];
	const plugin: ParsePlugin = {
		name: 'docs-pairs',
		document(root: NodeView) {
			for (let n = root.first_child; n; n = n.next) {
				const at = n.position;
				if (!at?.end || n.type === 'line_break') continue;
				found.push({
					type: n.type,
					tag: n.attrs.tag,
					start: at.start.offset,
					end: at.end.offset,
					text: md.slice(at.start.offset, at.end.offset)
				});
			}
		}
	};
	compile(md, { highlight: false, parse_plugins: [plugin] });
	return found;
}

/** How many `:::` containers a paragraph opens, less how many it closes. */
function container_change(node: Node): number {
	if (node.type !== 'paragraph') return 0;
	let d = 0;
	for (const line of node.text.split('\n')) {
		if (OPEN_RE.test(line)) d++;
		else if (CLOSE_RE.test(line)) d--;
	}
	return d;
}

const is_example_node = (n: Node): boolean =>
	n.type === 'code_fence' || (n.type === 'html' && PAIRED_COMPONENT_RE.test(n.text));

/** The page as blocks: a `:::` container is one block, an example when it holds nothing but
 *  examples (a code group). */
function blocks(md: string, all: readonly Node[]): { head: string; blocks: Block[] } {
	const out: Block[] = [];
	const first = all.find((n) => n.type !== 'frontmatter');
	const head_end = first ? first.start : md.length;
	let at = head_end;
	const take = (end: number): string => {
		const text = md.slice(at, end);
		at = end;
		return text;
	};
	for (let i = 0; i < all.length; i++) {
		const n = all[i]!;
		if (n.start < head_end) continue;
		let depth = container_change(n);
		if (depth > 0) {
			const inner: Node[] = [];
			let j = i + 1;
			for (; j < all.length && depth > 0; j++) {
				const m = all[j]!;
				depth += container_change(m);
				if (depth > 0) inner.push(m);
			}
			const last = all[Math.min(j, all.length) - 1]!;
			const bare = n.text.split('\n').length === 1 && last !== n && CLOSE_RE.test(last.text);
			const example = bare && inner.length > 0 && inner.every(is_example_node);
			out.push({ kind: example ? 'example' : 'words', text: take(last.end) });
			i = j - 1;
			continue;
		}
		let kind: Kind = 'words';
		if (n.type === 'html' && TOP_TAGS.has(String(n.tag))) kind = 'top';
		else if (n.type === 'heading' && n.text.startsWith('## ')) kind = 'section';
		else if (is_example_node(n)) kind = 'example';
		out.push({ kind, text: take(n.end) });
	}
	return { head: md.slice(0, head_end), blocks: [...out, { kind: 'words', text: md.slice(at) }] };
}

const pair = (words: string[], codes: string[]): string =>
	`\n\n${dedent`
		<section class="og-pair">
		<div class="og-words">

		${words.join('').trim()}

		</div>
		<div class="og-codes">

		${codes.join('').trim()}

		</div>
		</section>
	`}\n\n`;

/** The page as pairs, or null for a page with no top-level example. */
export function pairs_of(source: string): string | null {
	const md = source.replace(CRLF_G, '\n');
	const { head, blocks: all } = blocks(md, nodes(md));
	if (!all.some((b) => b.kind === 'example')) return null;
	let out = head;
	let words: string[] = [];
	let codes: string[] = [];
	const close = (): void => {
		if (words.join('').trim() || codes.length) out += pair(words, codes);
		words = [];
		codes = [];
	};
	for (const b of all) {
		if (b.kind === 'top') out += b.text;
		else {
			if (b.kind === 'section') close();
			(b.kind === 'example' ? codes : words).push(b.text);
		}
	}
	close();
	return out;
}

/** The Vite plugin: list it after `expandApi()`, before `content()`. */
export function pairs(): Plugin {
	return {
		name: 'docs-pairs',
		enforce: 'pre',
		transform(code, id) {
			if (!MARKDOWN_RE.test(id.split('?')[0]!) || !is_script_request(id)) return null;
			const out = pairs_of(code);
			return out === null ? null : { code: out, map: null };
		}
	};
}
