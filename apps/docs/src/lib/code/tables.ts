import type { NodeView, ParsePlugin } from 'mdsvex/compile';
import type { Rewrite } from './written.ts';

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

export function table_starts(found: number[]): ParsePlugin {
	return {
		name: 'docs-table-starts',
		table: {
			parse: (node) => () => {
				const at = node.position;
				if (!node.pending && at) found.push(at.start.offset);
			}
		}
	};
}

/** Writes `md` into `into` with each table's waiver before it; returns where an offset into `md`
 *  moved to. */
export function waive(
	into: Rewrite,
	md: string,
	found: readonly number[]
): (offset: number) => number {
	const starts = [...found].sort((a, b) => a - b);
	const added: number[] = [];
	let at = 0;
	let total = 0;
	for (const start of starts) {
		const line = md.lastIndexOf('\n', start - 1) + 1;
		const waiver = `${WAIVER}\n${md.slice(line, start)}`;
		into.copy(at, start);
		into.insert(waiver);
		total += waiver.length;
		added.push(total);
		at = start;
	}
	into.copy(at, md.length);
	return (offset: number): number => {
		let lo = 0;
		let hi = starts.length;
		while (lo < hi) {
			const mid = (lo + hi) >>> 1;
			if (starts[mid]! < offset) lo = mid + 1;
			else hi = mid;
		}
		return offset + (lo === 0 ? 0 : added[lo - 1]!);
	};
}
