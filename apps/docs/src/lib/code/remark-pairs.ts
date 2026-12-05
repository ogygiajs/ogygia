/**
 * Lays a docs page out as pairs: each `##` section's words on the left, its code examples beside
 * them on the right. A page with no top-level code example is left alone, and reads as one column.
 *
 * At the mdast stage the fences are still `code` nodes (the highlighter turns them into components
 * later), so the move is a plain reorder: each section becomes a `section.og-pair` holding a
 * `div.og-words` and a `div.og-codes`. A fence nested in a list or a container stays where it is,
 * with its words. Component scripts and styles stay at the top level, where Svelte needs them.
 */

type MdNode = {
	type: string;
	depth?: number;
	value?: string;
	children?: MdNode[];
	data?: Record<string, unknown>;
};

const SCRIPT_RE = /^\s*<(script|style)\b/i;
const TAG_RE = /<(\/?)([A-Za-z][\w.:-]*)\b[^>]*?(\/?)>/g;
const VOID_TAGS: ReadonlySet<string> = new Set([
	'br',
	'hr',
	'img',
	'input',
	'meta',
	'link',
	'source',
	'wbr'
]);

/** How many tags this markup leaves open (negative when it closes ones opened earlier). */
function depth_change(html: string): number {
	let d = 0;
	for (const [, closing, name, self] of html.matchAll(TAG_RE)) {
		if (self || VOID_TAGS.has(name.toLowerCase())) continue;
		d += closing ? -1 : 1;
	}
	return d;
}

/** A live example that belongs beside the words: one self-closing component marked `pair`. */
const PAIRED_COMPONENT_RE = /^\s*<[A-Z][\w.]*\b[^>]*\spair\b[^>]*\/>\s*$/;

/** A code example: a fence, a container that holds nothing but fences (a code group), or a
 *  component marked `pair`. */
const is_example = (n: MdNode): boolean =>
	n.type === 'code' ||
	(n.type === 'html' && PAIRED_COMPONENT_RE.test(n.value ?? '')) ||
	(n.type === 'containerDirective' &&
		!!n.children?.length &&
		n.children.every((c) => c.type === 'code' || is_example(c)));

const box = (type: string, tag: string, className: string, children: MdNode[]): MdNode => ({
	type,
	data: { hName: tag, hProperties: { className: [className] } },
	children
});

export function remarkPairs() {
	return (tree: MdNode): void => {
		const top = tree.children ?? [];
		if (!top.some(is_example)) return;
		const out: MdNode[] = [];
		let words: MdNode[] = [];
		let codes: MdNode[] = [];
		const close = () => {
			if (words.length || codes.length)
				out.push(
					box('pair', 'section', 'og-pair', [
						box('pairWords', 'div', 'og-words', words),
						box('pairCodes', 'div', 'og-codes', codes)
					])
				);
			words = [];
			codes = [];
		};
		// Markup a page writes around blocks (`<Tab>` … `</Tab>`) arrives as separate html nodes, so
		// everything between an open tag and its close stays together on the words side.
		let open = 0;
		for (const node of top) {
			if (node.type === 'html' && SCRIPT_RE.test(node.value ?? '')) {
				out.push(node);
				continue;
			}
			if (node.type === 'heading' && node.depth === 2 && open === 0) close();
			(open === 0 && is_example(node) ? codes : words).push(node);
			if (node.type === 'html') open = Math.max(0, open + depth_change(node.value ?? ''));
		}
		close();
		tree.children = out;
	};
}
