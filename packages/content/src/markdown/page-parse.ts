import { CompilerSession, compile_inputs, type NodeView, type ParsePlugin } from 'mdsvex/compile';
import { cache } from '@ogygia/machine';

const EXPLICIT_ID_RE = /^\{#([^}]+)\}$/;
const MAX_PAGES = 64;

/** A heading as the page's parse finds it: its lines from 0, and an explicit `{#id}`. */
export type ParsedHeading = {
	depth: number;
	text: string;
	id: string | null;
	start: number;
	end: number;
};

/** What a page's readers need from its parse, with offsets into the page as mdsvex reads it
 *  (`\r\n` as `\n`). */
export type PageParse = {
	/** Fenced code and code spans, as `[start, end)`. */
	code: Array<readonly [number, number]>;
	/** The frontmatter block, or null for none. */
	frontmatter: readonly [number, number] | null;
	headings: ParsedHeading[];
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
 */
export function page_parse(src: string): PageParse {
	const have = parses.get(src);
	if (have !== undefined) return have;
	const code: Array<readonly [number, number]> = [];
	const found: Array<ParsedHeading & { tail: readonly [number, number] | null }> = [];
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
		code_span: at_code,
		heading: {
			parse(node, ctx) {
				return () => {
					const at = node.position;
					if (!at?.end) return;
					const last = node.last_child;
					found.push({
						depth: node.depth ?? 0,
						text: ctx.text(node).trim(),
						id: null,
						tail: last?.type === 'mustache' ? span(last) : null,
						start: at.start.line - 1,
						end: at.end.line - 1
					});
				};
			}
		}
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
	const headings = found.map(({ tail, ...h }) => {
		const explicit = tail ? EXPLICIT_ID_RE.exec(parsed.source.slice(tail[0], tail[1])) : null;
		return explicit ? { ...h, id: explicit[1]! } : h;
	});
	const out: PageParse = { code, frontmatter, headings };
	parses.set(src, out);
	return out;
}
