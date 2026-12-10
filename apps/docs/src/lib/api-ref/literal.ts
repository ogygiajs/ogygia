import { CompilerSession, compile_inputs, type NodeView, type ParsePlugin } from 'mdsvex/compile';

const BRACE_G = /(\\?)([{}])/g;
const SMART_G = /['"]|\.(?=\.\.)|-(?=-)/g;

export type Span = readonly [start: number, end: number, text: string];

const entity = (_: string, escaped: string, b: string) =>
	escaped ? `${escaped}${b}` : b === '{' ? '&#123;' : '&#125;';

/** Where each node of the given types sits in a page, read with one mdsvex parse. */
export function spans(md: string, types: readonly string[]): Span[] {
	const found: Span[] = [];
	const wanted = new Set(types);
	const plugin: ParsePlugin = {
		name: 'api-ref spans',
		document: (root, ctx) => {
			const stack: NodeView[] = [root];
			for (let node = stack.pop(); node; node = stack.pop()) {
				const at = node.position;
				if (wanted.has(node.type) && at?.end)
					found.push([at.start.offset, at.end.offset, ctx.text(node)]);
				for (let child = node.first_child; child; child = child.next) stack.push(child);
			}
		}
	};
	new CompilerSession().parse(
		md,
		compile_inputs({
			highlight: false,
			parse_plugins: [plugin],
			frontmatter: { parse: () => ({}) }
		})
	);
	return found.sort((a, b) => a[0] - b[0]);
}

function outside(md: string, kept: readonly Span[], edit: (part: string) => string): string {
	let out = '';
	let at = 0;
	for (const [start, end] of kept) {
		if (start < at) continue;
		out += edit(md.slice(at, start)) + md.slice(start, end);
		at = end;
	}
	return out + edit(md.slice(at));
}

function inside(md: string, edited: readonly Span[], edit: (part: string) => string): string {
	let out = '';
	let at = 0;
	for (const [start, end] of edited) {
		if (start < at) continue;
		out += md.slice(at, start) + edit(md.slice(start, end));
		at = end;
	}
	return out + md.slice(at);
}

/**
 * Reference text as written: a brace outside code is a character, not an expression, and the
 * quotes, ellipses and dashes of its prose stay straight, as the JSDoc they come from has them.
 */
export function literal(md: string): string {
	const braced = outside(md, spans(md, ['code_span', 'code_fence']), (part) =>
		part.replace(BRACE_G, entity)
	);
	return inside(braced, spans(braced, ['text']), (part) => part.replace(SMART_G, '\\$&'));
}
