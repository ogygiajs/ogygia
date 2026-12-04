import { CompilerSession, compile_inputs, type NodeView, type ParsePlugin } from 'mdsvex/compile';
import type { Plugin } from 'vite';
import { is_docs_page } from './docs-page.ts';
import { table_starts, waive } from './tables.ts';
import { Rewrite, type WrittenPages } from './written.ts';

const CRLF_G = /\r\n/g;
const OPEN_RE = /^:::\s*[A-Za-z]/;
const CLOSE_RE = /^:::\s*$/;
const TOP_TAGS: ReadonlySet<string> = new Set(['script', 'style']);
const PAIRED_COMPONENT_RE = /^\s*<[A-Z][\w.]*\b[^>]*\spair\b[^>]*\/>\s*$/;

type Kind = 'top' | 'section' | 'example' | 'words';

type Block = { kind: Kind; start: number; end: number };

type Node = { type: string; tag: unknown; start: number; end: number; text: string };

type Range = readonly [start: number, end: number];

const WS_RE = /\s/;

function read_page(
	source: string,
	written: WrittenPages
): { page: Rewrite; nodes: Node[]; waived: boolean } {
	const raw = source.replace(CRLF_G, '\n');
	const spans: Omit<Node, 'text'>[] = [];
	const tables: number[] = [];
	const plugin: ParsePlugin = {
		name: 'docs-pairs',
		document(root: NodeView) {
			for (let n = root.first_child; n; n = n.next) {
				const at = n.position;
				if (!at?.end || n.type === 'line_break') continue;
				spans.push({ type: n.type, tag: n.attrs.tag, start: at.start.offset, end: at.end.offset });
			}
		}
	};
	new CompilerSession().parse(
		raw,
		compile_inputs({
			highlight: false,
			parse_plugins: [plugin, table_starts(tables)],
			frontmatter: { parse: () => ({}) }
		})
	);
	const page = written.rewrite(source, raw);
	const moved = waive(page, raw, tables);
	const md = page.text;
	const nodes = spans.map((s) => {
		const start = moved(s.start);
		const end = moved(s.end);
		return { ...s, start, end, text: md.slice(start, end) };
	});
	return { page, nodes, waived: tables.length > 0 };
}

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

function blocks(md: string, all: readonly Node[]): { head: number; blocks: Block[] } {
	const out: Block[] = [];
	const first = all.find((n) => n.type !== 'frontmatter');
	const head = first ? first.start : md.length;
	let at = head;
	const take = (kind: Kind, end: number): void => {
		out.push({ kind, start: at, end });
		at = end;
	};
	for (let i = 0; i < all.length; i++) {
		const n = all[i]!;
		if (n.start < head) continue;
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
			take(example ? 'example' : 'words', last.end);
			i = j - 1;
			continue;
		}
		let kind: Kind = 'words';
		if (n.type === 'html' && TOP_TAGS.has(String(n.tag))) kind = 'top';
		else if (n.type === 'heading' && n.text.startsWith('## ')) kind = 'section';
		else if (is_example_node(n)) kind = 'example';
		take(kind, n.end);
	}
	take('words', md.length);
	return { head, blocks: out };
}

function trimmed(md: string, ranges: readonly Range[]): Range[] {
	const out = ranges.filter(([s, e]) => e > s).map(([s, e]): [number, number] => [s, e]);
	while (out.length) {
		const first = out[0]!;
		while (first[0] < first[1] && WS_RE.test(md[first[0]]!)) first[0]++;
		if (first[0] < first[1]) break;
		out.shift();
	}
	while (out.length) {
		const last = out[out.length - 1]!;
		while (last[1] > last[0] && WS_RE.test(md[last[1] - 1]!)) last[1]--;
		if (last[1] > last[0]) break;
		out.pop();
	}
	return out;
}

function pair(page: Rewrite, md: string, words: readonly Range[], codes: readonly Range[]): void {
	page.insert('\n\n<section class="og-pair">\n<div class="og-words">\n\n');
	for (const [s, e] of trimmed(md, words)) page.copy(s, e);
	page.insert('\n\n</div>\n<div class="og-codes">\n\n');
	for (const [s, e] of trimmed(md, codes)) page.copy(s, e);
	page.insert('\n\n</div>\n</section>\n\n');
}

/** The page as pairs, with each table's waiver, or null for a page with no top-level example and
 *  no table. Where each line of it was written is kept in `written`. */
export function page_of(source: string, written: WrittenPages): string | null {
	const { page, nodes, waived } = read_page(source, written);
	const md = page.text;
	const { head, blocks: all } = blocks(md, nodes);
	if (!all.some((b) => b.kind === 'example')) return waived ? written.keep(page) : null;
	const out = new Rewrite(md, page.keys);
	out.copy(0, head);
	let words: Range[] = [];
	let codes: Range[] = [];
	const close = (): void => {
		if (trimmed(md, words).length || codes.length) pair(out, md, words, codes);
		words = [];
		codes = [];
	};
	for (const b of all) {
		if (b.kind === 'top') out.copy(b.start, b.end);
		else {
			if (b.kind === 'section') close();
			(b.kind === 'example' ? codes : words).push([b.start, b.end]);
		}
	}
	close();
	return written.keep(out);
}

/** The Vite plugin: list it after `expandApi()`, before `content()`. It keeps where each line it
 *  writes was written in `written`. */
export function pairs(written: WrittenPages): Plugin {
	return {
		name: 'docs-pairs',
		enforce: 'pre',
		transform(code, id) {
			if (!is_docs_page(id)) return null;
			const out = page_of(code, written);
			return out === null ? null : { code: out, map: null };
		}
	};
}
