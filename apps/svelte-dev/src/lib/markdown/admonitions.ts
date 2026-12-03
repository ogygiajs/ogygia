/**
 * svelte.dev admonition blockquotes, as an mdsvex parse plugin. Ports the `blockquote()` handler
 * from @sveltejs/site-kit's renderer:
 *
 *   > [!NOTE] …        →  <blockquote class="note">…</blockquote>
 *   > [!DETAILS] Title →  <blockquote class="note"><details><summary>Title</summary>…</details></blockquote>
 *   > [!LEGACY] …      →  <blockquote><details class="legacy"><summary>Legacy mode</summary>…</details></blockquote>
 *   > [!DEPRECATED] …  →  <blockquote class="deprecated">…</blockquote>
 */
import type { NodeView, ParsePlugin } from 'mdsvex/compile';

const MARKER = /^\s*\[!(NOTE|LEGACY|DETAILS|DEPRECATED)\]\s?/;

/** The nodes of a paragraph's first line, before its first line break. */
function first_line(p: NodeView): NodeView[] {
	const nodes: NodeView[] = [];
	for (let c = p.first_child; c && c.type !== 'soft_break'; c = c.next) nodes.push(c);
	return nodes;
}

/** Take the first `length` characters of the line off the paragraph. */
function drop(p: NodeView, line: NodeView[], length: number): void {
	let left = length;
	for (const node of line) {
		if (left <= 0) break;
		const text = node.text_content;
		node.remove();
		if (text.length > left) p.prepend('text', text.slice(left));
		left -= text.length;
	}
}

function details(bq: NodeView, summary: string, attributes: Record<string, string> = {}): void {
	const d = bq.wrap_inner('html', { tag: 'details', attributes });
	d.prepend('html', { tag: 'summary' }).append('text', summary);
}

export const admonitions: ParsePlugin = {
	name: 'svelte-dev admonitions',
	block_quote: {
		parse: (bq) => () => {
			const p = bq.first_child;
			if (p?.type !== 'paragraph') return;
			const line = first_line(p);
			const text = line.map((n) => n.text_content).join('');
			const m = MARKER.exec(text);
			if (!m) return;
			const kind = m[1];
			if (kind === 'DETAILS') {
				const brk = line.at(-1)?.next;
				for (const n of line) n.remove();
				brk?.remove();
				bq.attrs.class = 'note';
				details(bq, text.slice(m[0].length).trim() || 'Details');
			} else {
				drop(p, line, m[0].length);
				if (p.first_child?.type === 'soft_break') p.first_child.remove();
				if (kind === 'NOTE') bq.attrs.class = 'note';
				else if (kind === 'DEPRECATED') bq.attrs.class = 'deprecated';
				else details(bq, 'Legacy mode', { class: 'legacy' });
			}
			if (!p.first_child) p.remove();
		}
	}
};
