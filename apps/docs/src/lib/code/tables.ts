/**
 * Markdown tables, readable by keyboard and by screen reader.
 *
 * - Every table takes focus: a narrow screen scrolls a wide table sideways inside its own box
 *   (doc-skin.css), and a box that scrolls must take focus for the arrow keys to move it. Svelte
 *   checks a `<table>` that takes focus as a mistake, so `tableWaivers()` writes the waiver for that
 *   check before each table, and the `tables` parse plugin gives the table its `tabindex`.
 * - A table whose top-left heading is blank is a two-way table: its first column names each row.
 *   Those cells become row headings, and the blank corner an ordinary cell, so every value has a
 *   heading on both sides.
 */
import { compile, type NodeView, type ParsePlugin } from 'mdsvex/compile';
import type { Plugin } from 'vite';
import { is_script_request } from '@ogygia/compiler';

const MARKDOWN_RE = /\.(svx|md)$/;
const CRLF_G = /\r\n/g;
const WAIVER = '<!-- svelte-ignore a11y_no_noninteractive_tabindex -->';

type Attributes = Record<string, string>;

function as_html(node: NodeView, tag: string, attributes: Attributes = {}): void {
	for (const k of Object.keys(node.attrs)) delete node.attrs[k];
	node.type = 'html';
	node.attrs.tag = tag;
	node.attrs.attributes = attributes;
}

const two_way = (header: NodeView | null): boolean =>
	header?.type === 'table_header' && header.first_child?.first_child == null;

function cells(row: NodeView, align: readonly unknown[], first: string, rest: string): void {
	let i = 0;
	for (let c = row.first_child; c; c = c.next) {
		if (c.type !== 'table_cell') continue;
		const a = align[i];
		const attributes: Attributes = typeof a === 'string' && a !== 'none' ? { align: a } : {};
		if (i === 0 && first === 'th') attributes.scope = 'row';
		as_html(c, i === 0 ? first : rest, attributes);
		i++;
	}
}

function row_headings(table: NodeView): void {
	const alignments = table.attrs.alignments;
	const align: readonly unknown[] = Array.isArray(alignments) ? alignments : [];
	for (let part = table.first_child; part; part = part.next) {
		if (part.type === 'table_header') {
			const tr = part.wrap_inner('html');
			cells(tr, align, 'td', 'th');
			as_html(tr, 'tr');
			as_html(part, 'thead');
		} else if (part.type === 'html') {
			for (let row = part.first_child; row; row = row.next) {
				cells(row, align, 'th', 'td');
				as_html(row, 'tr');
			}
			as_html(part, 'tbody');
		}
	}
	as_html(table, 'table', { tabindex: '0' });
}

/** The parse plugin, for `markdown.parsePlugins`: every table takes focus, and a two-way table's
 *  first column is its row headings. */
export const tables: ParsePlugin = {
	name: 'docs-tables',
	table_row: {
		parse: (node) => () => {
			if (node.pending || !two_way(node.prev)) return;
			node.wrap_from('html', { tag: 'tbody' });
		}
	},
	table: {
		parse: (table) => () => {
			if (table.pending) return;
			if (two_way(table.first_child)) row_headings(table);
			else table.attrs.tabindex = '0';
		}
	}
};

/** Where each table of `md` starts. */
function table_starts(md: string): number[] {
	const found: number[] = [];
	const plugin: ParsePlugin = {
		name: 'docs-table-starts',
		table: {
			parse: (node) => () => {
				const at = node.position;
				if (!node.pending && at) found.push(at.start.offset);
			}
		}
	};
	compile(md, { highlight: false, parse_plugins: [plugin] });
	return found.sort((a, b) => a - b);
}

/** `md` with the waiver for Svelte's focusable-table check on the line before each table, or null
 *  for a page with no table. */
export function with_waivers(source: string): string | null {
	const md = source.replace(CRLF_G, '\n');
	const starts = table_starts(md);
	if (!starts.length) return null;
	const out: string[] = [];
	let at = 0;
	for (const start of starts) {
		const line = md.lastIndexOf('\n', start - 1) + 1;
		out.push(md.slice(at, start), WAIVER, '\n', md.slice(line, start));
		at = start;
	}
	out.push(md.slice(at));
	return out.join('');
}

/** The Vite plugin: list it after `pairs()`, before `content()`. */
export function tableWaivers(): Plugin {
	return {
		name: 'docs-table-waivers',
		enforce: 'pre',
		transform(code, id) {
			if (!MARKDOWN_RE.test(id.split('?')[0]!) || !is_script_request(id)) return null;
			const out = with_waivers(code);
			return out === null ? null : { code: out, map: null };
		}
	};
}
