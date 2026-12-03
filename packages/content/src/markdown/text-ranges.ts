import { compile, highlight_error_at, type NodeView, type ParsePlugin } from 'mdsvex/compile';
import { OgygiaError } from '../messages/build.ts';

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

/** Where an error mdsvex threw points in the page: its line and column, or the page's start. */
export function error_at(e: unknown): { line: number; column: number } {
	const at = highlight_error_at(e);
	if (at) return at;
	const o = e as { line?: unknown; column?: unknown; start?: { line?: unknown; column?: unknown } };
	const line = typeof o.line === 'number' ? o.line : o.start?.line;
	const column = typeof o.column === 'number' ? o.column : o.start?.column;
	return {
		line: typeof line === 'number' ? line : 1,
		column: typeof column === 'number' ? column : 0
	};
}

/**
 * Where mdsvex reads a markdown page's source as text, never as Svelte: its frontmatter, fenced
 * code and code spans, as `[start, end)` offsets. The compiler's macro check skips them: a call
 * written there is a sample. A page mdsvex refuses fails with `content_markdown_compile_failed`,
 * naming `file`, as its compile would.
 */
export function text_ranges(src: string, file: string): Array<readonly [number, number]> {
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
			strict_directives: false,
			parse_plugins: [reader],
			frontmatter: {
				parse: () => {
					front = true;
					return {};
				}
			}
		});
	} catch (e) {
		throw new OgygiaError('content_markdown_compile_failed', {
			file,
			...error_at(e),
			message: e instanceof Error ? e.message : String(e)
		});
	}
	if (front) {
		FRONTMATTER_CLOSE_G.lastIndex = src.indexOf('\n') + 1;
		const close = FRONTMATTER_CLOSE_G.exec(src);
		if (close) ranges.push([0, close.index + close[0].length]);
	}
	return ranges;
}
