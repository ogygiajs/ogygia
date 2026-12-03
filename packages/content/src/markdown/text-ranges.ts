import { compile, type NodeView, type ParsePlugin } from 'mdsvex/compile';

const FRONTMATTER_CLOSE_G = /^---[ \t]*\r?$/gm;

function source_offset(src: string): (offset: number) => number {
	const crlf: number[] = [];
	for (let i = src.indexOf('\r\n'); i !== -1; i = src.indexOf('\r\n', i + 2))
		crlf.push(i - crlf.length);
	if (crlf.length === 0) return (offset) => offset;
	return (offset) => {
		let lo = 0;
		let hi = crlf.length;
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if (crlf[mid]! < offset) lo = mid + 1;
			else hi = mid;
		}
		return offset + lo;
	};
}

/**
 * Where mdsvex reads a markdown page's source as text, never as Svelte: its frontmatter, fenced
 * code and code spans, as `[start, end)` offsets. The compiler's macro check skips them: a call
 * written there is a sample.
 */
export function text_ranges(src: string): Array<readonly [number, number]> {
	const ranges: Array<readonly [number, number]> = [];
	const source = source_offset(src);
	const code = {
		parse: (node: NodeView) => () => {
			const at = node.position;
			if (at?.end) ranges.push([source(at.start.offset), source(at.end.offset)]);
		}
	};
	const reader: ParsePlugin = { name: 'ogygia text ranges', code_fence: code, code_span: code };
	let front = false;
	try {
		compile(src, {
			highlight: false,
			parse_plugins: [reader],
			frontmatter: {
				parse: () => {
					front = true;
					return {};
				}
			}
		});
		// oxlint-disable-next-line ogygia/no-silent-failures -- a page mdsvex refuses fails its own compile, which names the fault; the ranges read so far stand
	} catch {}
	if (front) {
		FRONTMATTER_CLOSE_G.lastIndex = src.indexOf('\n') + 1;
		const close = FRONTMATTER_CLOSE_G.exec(src);
		if (close) ranges.push([0, close.index + close[0].length]);
	}
	return ranges;
}
