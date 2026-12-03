import { compile, type NodeView } from 'mdsvex/compile';
import type { MarkdownFormat } from '../src/parse/scan.ts';

const FRONTMATTER_CLOSE_G = /^---[ \t]*\r?$/gm;

/** What content's `text_ranges` reads (the test of the two together is content's
 *  test/markdown-code.test.ts), for the LF pages these tests write: mdsvex 1.x's frontmatter,
 *  fenced code and code spans. */
export function mdsvex_text(src: string): Array<readonly [number, number]> {
	const ranges: Array<readonly [number, number]> = [];
	const code = {
		parse: (node: NodeView) => () => {
			const at = node.position;
			if (at?.end) ranges.push([at.start.offset, at.end.offset]);
		}
	};
	let front = false;
	compile(src, {
		highlight: false,
		parse_plugins: [{ name: 'test text ranges', code_fence: code, code_span: code }],
		frontmatter: {
			parse: () => {
				front = true;
				return {};
			}
		}
	});
	if (front) {
		FRONTMATTER_CLOSE_G.lastIndex = src.indexOf('\n') + 1;
		const close = FRONTMATTER_CLOSE_G.exec(src);
		if (close) ranges.push([0, close.index + close[0].length]);
	}
	return ranges;
}

/** A markdown format read as mdsvex 1.x reads it, for `extensions`. */
export function markdown_format(...extensions: string[]): MarkdownFormat {
	return { extensions, text: mdsvex_text };
}
