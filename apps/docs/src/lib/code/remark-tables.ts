/**
 * Markdown tables, readable by keyboard and by screen reader.
 *
 * - Every table takes focus: a narrow screen scrolls a wide table sideways inside its own box
 *   (doc-skin.css), and a box that scrolls must take focus for the arrow keys to move it. Svelte
 *   checks a `<table>` that takes focus as a mistake, so each one carries the waiver for that check.
 * - A table whose top-left heading is blank is a two-way table: its first column names each row.
 *   Those cells become row headings, and the blank corner an ordinary cell, so every value has a
 *   heading on both sides.
 */

type MdNode = {
	type: string;
	value?: string;
	children?: MdNode[];
	data?: { hName?: string; hProperties?: Record<string, unknown> } & Record<string, unknown>;
};

const WAIVER = '<!-- svelte-ignore a11y_no_noninteractive_tabindex -->';

const props = (node: MdNode, add: Record<string, unknown>, tag?: string): void => {
	node.data ??= {};
	if (tag) node.data.hName = tag;
	node.data.hProperties = { ...node.data.hProperties, ...add };
};

function table(node: MdNode): void {
	props(node, { tabIndex: 0 });
	const [head, ...rows] = node.children ?? [];
	const corner = head?.children?.[0];
	if (!corner || corner.children?.length) return;
	props(corner, {}, 'td');
	for (const row of rows) {
		const first = row.children?.[0];
		if (first) props(first, { scope: 'row' }, 'th');
	}
}

function walk(node: MdNode): void {
	const kids = node.children;
	if (!kids) return;
	for (let i = 0; i < kids.length; i++) {
		const kid = kids[i];
		if (kid.type === 'table') {
			table(kid);
			kids.splice(i, 0, { type: 'html', value: WAIVER });
			i++;
		} else walk(kid);
	}
}

export function remarkTables() {
	return (tree: MdNode): void => walk(tree);
}
