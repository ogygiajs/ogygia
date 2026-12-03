import type { OverlayItem } from '@twinkleplop/core';
import type { Fence } from './code.ts';

const MARKS = Symbol('ogygia.marks');

/** The marker dialects a fence carries, set by {@link mark_fence} and read where it highlights. */
export type Marks = { diff?: true; inline?: { add: string; remove: string } };

type MarkedMeta = Record<symbol, Marks | undefined>;

/** The fence, carrying `marks` beside the ones it had: its markers are taken out where each of its
 *  variants is highlighted, so a variant generator sees the marked source. */
export function mark_fence(fence: Fence, marks: Marks): Fence {
	const have = (fence.meta as MarkedMeta)[MARKS];
	const meta: Record<string | symbol, unknown> = { ...fence.meta, [MARKS]: { ...have, ...marks } };
	return { ...fence, meta: meta as Fence['meta'] };
}

const DIFF_SKIP: ReadonlySet<string> = new Set([
	'diff',
	'yaml',
	'yml',
	'markdown',
	'md',
	'mdx',
	'svx'
]);
const INLINE_SKIP: ReadonlySet<string> = new Set(['diff', 'markdown', 'md', 'mdx', 'svx']);
const DIFF_ADD = 'og-diff og-diff-add';
const DIFF_REMOVE = 'og-diff og-diff-remove';

/** A fence's code with its markers taken out, and the overlays that put their classes back. */
export type Marked = { source: string; overlays: OverlayItem[] };

/** Take the markers of every dialect the fence carries out of `source`: the line markers first,
 *  then the inline ones. A fence with none, or in a language whose syntax the markers are, keeps
 *  its source as written. */
export function take_marks(source: string, lang: string, meta: Fence['meta'] | undefined): Marked {
	const marks = meta === undefined ? undefined : (meta as MarkedMeta)[MARKS];
	const lower = lang.toLowerCase();
	let out: Marked = { source, overlays: [] };
	if (marks?.diff && !DIFF_SKIP.has(lower)) out = take_diff_lines(out.source);
	if (marks?.inline && !INLINE_SKIP.has(lower)) {
		const inline = take_inline_marks(out.source, marks.inline);
		out = { source: inline.source, overlays: [...out.overlays, ...inline.overlays] };
	}
	return out;
}

/** `+++ ` and `--- ` line prefixes (or a bare `+++` / `---` line) taken out, each line classed
 *  added or removed. */
export function take_diff_lines(source: string): Marked {
	const add: number[] = [];
	const remove: number[] = [];
	const lines = source.split('\n').map((line, i) => {
		if (line === '+++' || line.startsWith('+++ ')) {
			add.push(i + 1);
			return line.slice(4);
		}
		if (line === '---' || line.startsWith('--- ')) {
			remove.push(i + 1);
			return line.slice(4);
		}
		return line;
	});
	if (!add.length && !remove.length) return { source, overlays: [] };
	const overlays: OverlayItem[] = [];
	if (add.length) overlays.push({ lines: add, class: DIFF_ADD });
	if (remove.length) overlays.push({ lines: remove, class: DIFF_REMOVE });
	return { source: lines.join('\n'), overlays };
}

type Marker = '+++' | '---';

function alone_on_line(src: string, i: number, len: number): boolean {
	const bol = src.lastIndexOf('\n', i - 1) + 1;
	let eol = src.indexOf('\n', i + len);
	if (eol === -1) eol = src.length;
	return src.slice(bol, i).trim() === '' && src.slice(i + len, eol).trim() === '';
}

/** `+++added+++` and `---removed---` pairs: the delimiters taken out, what each pair held classed.
 *  A marker pairs with the next marker when it is the same one; an unpaired marker, and a `---`
 *  alone on its line, stay as written. */
export function take_inline_marks(
	source: string,
	classes: { add: string; remove: string }
): Marked {
	const found: Array<{ at: number; m: Marker }> = [];
	for (let i = 0; i < source.length - 2; i++) {
		const m = source.slice(i, i + 3);
		if (m !== '+++' && m !== '---') continue;
		if (m === '---' && alone_on_line(source, i, 3)) continue;
		found.push({ at: i, m });
		i += 2;
	}
	if (found.length < 2) return { source, overlays: [] };
	let out = '';
	let last = 0;
	const overlays: OverlayItem[] = [];
	for (let i = 0; i < found.length - 1; i++) {
		const open = found[i]!;
		const close = found[i + 1]!;
		if (close.m !== open.m) continue;
		out += source.slice(last, open.at);
		const content = source.slice(open.at + 3, close.at);
		const start = out.length;
		out += content;
		if (content.length) {
			overlays.push({
				start,
				end: out.length,
				class: open.m === '+++' ? classes.add : classes.remove
			});
		}
		last = close.at + 3;
		i++;
	}
	if (last === 0) return { source, overlays: [] };
	return { source: out + source.slice(last), overlays };
}
