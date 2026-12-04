// HELD PARTS ARE CUT WHERE THE BROWSER PUTS THEIR ELEMENTS. For any matched element, each outermost
// held element (or its children, for holdContent) is cut exactly where parse5 (the HTML spec's
// parser) starts and ends it, and its mark sits where it sat; one the browser closes without an end
// tag of its own fails the element. svg and math read `/>` as a close, their HTML integration points
// (foreignObject, mi) do not.
import { describe, expect, it } from 'vitest';
import { fc, fuzz, parse_in } from '@ogygia/config/html-fuzz';
import { hold_out, holds } from '../src/hold.ts';

const HELD = 'x-panel';

type Tree = { node: string; svg: string; math: string };

/** Well-nested markup a parser closes nothing of by itself, but a held name closed on itself. */
const TREE = fc.letrec<Tree>((tie) => ({
	node: fc.oneof(
		{ maxDepth: 4 },
		fc.constantFrom(
			't',
			`<${HELD}/>`,
			'<br>',
			'<svg><foreignObject></svg></foreignObject>',
			'<svg><![CDATA[a>b<x-panel>c]]><style><x-panel/></style></svg>'
		),
		fc
			.tuple(
				fc.constantFrom(HELD, HELD, 'x-box', 'span', 'div', 'b'),
				fc.array(tie('node'), { maxLength: 3 })
			)
			.map(([name, kids]) => `<${name}>${kids.join('')}</${name}>`),
		fc.array(tie('svg'), { maxLength: 3 }).map((kids) => `<svg>${kids.join('')}</svg>`),
		fc.array(tie('math'), { maxLength: 2 }).map((kids) => `<math>${kids.join('')}</math>`)
	),
	svg: fc.oneof(
		{ maxDepth: 4 },
		fc.constantFrom('<path/>', `<${HELD}/>`, '<title>t</title>'),
		fc
			.tuple(fc.constantFrom('g', HELD), fc.array(tie('svg'), { maxLength: 2 }))
			.map(([name, kids]) => `<${name}>${kids.join('')}</${name}>`),
		fc
			.array(tie('node'), { maxLength: 2 })
			.map((kids) => `<foreignObject>${kids.join('')}</foreignObject>`)
	),
	math: fc.oneof(
		{ maxDepth: 4 },
		fc.constantFrom('<mo/>', `<${HELD}/>`),
		fc.array(tie('node'), { maxLength: 2 }).map((kids) => `<mi>${kids.join('')}</mi>`)
	)
}));

const ROOT = fc
	.array(TREE.node, { maxLength: 4 })
	.map((kids) => `<x-card>${kids.join('')}</x-card>`);

interface Node {
	tagName?: string;
	namespaceURI?: string;
	childNodes?: Node[];
	sourceCodeLocation?: {
		startTag?: { startOffset: number; endOffset: number };
		endTag?: { endOffset: number };
	} | null;
}

/** A held element as parse5 builds it: where its start tag is, and where its own end tag ends
 *  (`null` when the parser closed it for it). */
interface Found {
	start: number;
	tag_end: number;
	end: number | null;
}

/** The outermost held elements inside the root (for holdContent, the ones with children to hold:
 *  a foreign one closed on itself has none), and whether any element of the held name in the root,
 *  outermost or not, was closed by the parser for it. */
function outermost(html: string, content: boolean): { els: Found[]; unclosed: boolean } {
	const els: Found[] = [];
	let unclosed = false;
	const walk = (node: Node, in_root: boolean, in_held: boolean) => {
		for (const child of node.childNodes ?? []) {
			const loc = child.sourceCodeLocation;
			if (child.tagName === HELD && in_root && loc?.startTag) {
				const { startOffset: start, endOffset: tag_end } = loc.startTag;
				const html_ns = child.namespaceURI === 'http://www.w3.org/1999/xhtml';
				const self = !html_ns && html.slice(start, tag_end).endsWith('/>');
				const end = self ? tag_end : (loc.endTag?.endOffset ?? null);
				if (end === null) unclosed = true;
				if (!in_held && !(content && self)) els.push({ start, tag_end, end });
				walk(child, true, in_held || !(content && self));
				continue;
			}
			walk(child, in_root || child.tagName === 'x-card', in_held);
		}
	};
	walk(parse_in(html) as Node, false, false);
	return { els, unclosed };
}

describe('held parts against the browser', () => {
	it('hold: each outermost held element is cut from its start tag to its own end, and its mark sits in its place', () => {
		fuzz(
			ROOT,
			(html) => {
				const { els, unclosed } = outermost(html, false);
				const got = hold_out(html, holds([HELD]), null);
				const why = JSON.stringify(html);
				if (els.some((el) => el.end === null) || (unclosed && got !== null && 'code' in got)) {
					expect(got && 'code' in got ? got.code : got, why).toBe('rewrite_held_unclosed');
					return;
				}
				if (!els.length) {
					expect(got, why).toBeNull();
					return;
				}
				const out: string[] = [];
				let pos = 0;
				els.forEach((el, n) => {
					out.push(html.slice(pos, el.start), `<og-held og-i="${n}"></og-held>`);
					pos = el.end!;
				});
				out.push(html.slice(pos));
				expect(got, why).toEqual({
					html: out.join(''),
					parts: els.map((el) => ({ content: false, html: html.slice(el.start, el.end!) }))
				});
			},
			{ runs: 500 }
		);
	});

	it('holdContent: each outermost held element keeps its tags, its children are cut out, and the mark is its only child', () => {
		fuzz(
			ROOT,
			(html) => {
				const { els, unclosed } = outermost(html, true);
				const got = hold_out(html, null, holds([HELD]));
				const why = JSON.stringify(html);
				if (els.some((el) => el.end === null) || (unclosed && got !== null && 'code' in got)) {
					expect(got && 'code' in got ? got.code : got, why).toBe('rewrite_held_unclosed');
					return;
				}
				if (!els.length) {
					expect(got, why).toBeNull();
					return;
				}
				const out: string[] = [];
				let pos = 0;
				const close = `</${HELD}>`.length;
				els.forEach((el, n) => {
					const name_end = el.start + 1 + HELD.length;
					out.push(
						html.slice(pos, name_end),
						` og-hc="${n}"`,
						html.slice(name_end, el.tag_end),
						`<og-held og-i="${n}"></og-held>`
					);
					pos = el.end! - close;
				});
				out.push(html.slice(pos));
				expect(got, why).toEqual({
					html: out.join(''),
					parts: els.map((el) => ({
						content: true,
						html: html.slice(el.tag_end, el.end! - close)
					}))
				});
			},
			{ runs: 500 }
		);
	});
});
