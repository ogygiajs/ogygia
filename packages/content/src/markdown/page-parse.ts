import {
	CompilerSession,
	compile_inputs,
	parsed_text,
	type NodeView,
	type ParsePlugin,
	type TextSection
} from 'mdsvex/compile';
import { cache } from '@ogygia/machine';

const MAX_PAGES = 64;

/** What a page's readers need from its parse, with offsets into the page as mdsvex reads it
 *  (`\r\n` as `\n`). */
export type PageParse = {
	/** Fenced code and code spans, as `[start, end)`. */
	code: Array<readonly [number, number]>;
	/** The frontmatter block, or null for none. */
	frontmatter: readonly [number, number] | null;
	/** The page's plain text by heading, code blocks left out, as mdsvex reads it. */
	sections: TextSection[];
};

const session = new CompilerSession();
const parses = cache<string, PageParse>({ name: 'page parses', max: MAX_PAGES });

const span = (node: NodeView): readonly [number, number] | null => {
	const at = node.position;
	return at?.end ? [at.start.offset, at.end.offset] : null;
};

/**
 * A page parsed once for the macro check and the search index, with nothing rendered and its
 * frontmatter left unread. Throws what mdsvex throws for a page it refuses; a refused page is not
 * kept.
 *
 * @heisenbench linear in src
 */
export function page_parse(src: string): PageParse {
	const have = parses.get(src);
	if (have !== undefined) return have;
	const code: Array<readonly [number, number]> = [];
	let frontmatter: readonly [number, number] | null = null;
	const at_code = {
		parse: (node: NodeView) => () => {
			const range = span(node);
			if (range) code.push(range);
		}
	};
	const reader: ParsePlugin = {
		name: 'ogygia page parse',
		frontmatter: {
			parse: (node: NodeView) => () => {
				frontmatter = span(node);
			}
		},
		code_fence: at_code,
		code_span: at_code
	};
	const parsed = session.parse(
		src,
		compile_inputs({
			highlight: false,
			strict_directives: false,
			parse_plugins: [reader],
			frontmatter: { parse: () => ({}) }
		})
	);
	try {
		const { sections } = parsed_text(parsed, { code_blocks: false });
		const out: PageParse = { code, frontmatter, sections };
		parses.set(src, out);
		return out;
	} finally {
		session.drop(parsed);
	}
}
