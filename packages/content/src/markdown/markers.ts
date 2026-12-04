import type { HighlightOptions } from 'mdsvex/highlight';
import type { Fence, MetaParser } from './code.ts';

type Overlays = NonNullable<NonNullable<HighlightOptions['render']>['overlays']>;

/** The marker dialects a fence carries, under `meta.marks`, read where it is highlighted. */
export type Marks = { diff?: true; inline?: { add: string; remove: string } };

/** A fence's code with its markers taken out, and the overlays that put their classes back. */
export type Marked = { source: string; overlays: Overlays };

export type InlineMarkerOptions = {
	/** Class(es) for the wrapping `<span>`s. Defaults style via `theme.css` (`og-mark-*`); pass your
	 *  own to match an existing skin (svelte.dev uses `highlight add` / `highlight remove`). */
	classes?: { add?: string; remove?: string };
};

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
const DIFF_ADD = 'diff-add';
const DIFF_REMOVE = 'diff-del';

function marks_of(fence: Fence): Marks {
	const m = fence.meta.marks;
	if (typeof m !== 'object' || m === null) return {};
	const diff = 'diff' in m && m.diff === true;
	const inline = 'inline' in m ? m.inline : undefined;
	const classes =
		typeof inline === 'object' &&
		inline !== null &&
		'add' in inline &&
		'remove' in inline &&
		typeof inline.add === 'string' &&
		typeof inline.remove === 'string'
			? { add: inline.add, remove: inline.remove }
			: undefined;
	return { ...(diff ? { diff } : {}), ...(classes ? { inline: classes } : {}) };
}

function marked(fence: Fence, marks: Marks): Fence {
	return { ...fence, meta: { ...fence.meta, marks: { ...marks_of(fence), ...marks } } };
}

/**
 * `+++` / `---` DIFF MARKERS, svelte.dev's fence dialect for "change this code" prose. A line
 * starting `+++ ` reads as added, `--- ` as removed; the marker is taken out before the code is
 * highlighted, and the line is classed `diff-add` / `diff-del`, as mdsvex's `[!add]` / `[!del]`
 * markers class it:
 *
 *   ```js
 *   --- export let count;
 *   +++ let { count } = $props();
 *   ```
 *
 * A fence-meta parser for `code.meta`. Languages where a leading `---` is real syntax (yaml,
 * markdown, diff) are left as written.
 */
export function diff_markers(): MetaParser {
	return (fence) => marked(fence, { diff: true });
}

/**
 * `+++added+++` / `---removed---` INLINE diff markers, svelte.dev's fence dialect for a changed
 * span inside a line. The delimiters are taken out where the fence is highlighted, and what each
 * pair held is wrapped in a `<span>` of its class. A `---` alone on a line, and twoslash's
 * `---cut---` directives, are never markers;
 * markers pair with the next marker of the same kind; an unpaired marker stays as written.
 * Markdown-family fences, and `diff`, show the markers as written.
 */
export function inline_markers(options: InlineMarkerOptions = {}): MetaParser {
	const inline = {
		add: options.classes?.add ?? 'og-mark og-mark-add',
		remove: options.classes?.remove ?? 'og-mark og-mark-remove'
	};
	return (fence) => marked(fence, { inline });
}

/** Take the markers of every dialect the fence carries out of its source: the line markers first,
 *  then the inline ones. A fence with none, or in a language whose syntax the markers are, keeps
 *  its source as written.
 *  @heisenbench linear in fence */
export function take_marks(fence: Fence): Marked {
	const marks = marks_of(fence);
	const lang = fence.lang.toLowerCase();
	let out: Marked = { source: fence.source, overlays: [] };
	if (marks.diff && !DIFF_SKIP.has(lang)) out = take_diff_lines(out.source);
	if (marks.inline && !INLINE_SKIP.has(lang)) {
		const inline = take_inline_marks(out.source, marks.inline);
		out = { source: inline.source, overlays: [...out.overlays, ...inline.overlays] };
	}
	return out;
}

/** `+++ ` and `--- ` line prefixes (or a bare `+++` / `---` line) taken out, each line classed
 *  added or removed.
 *  @heisenbench linear in source */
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
	const overlays: Overlays = [];
	if (add.length) overlays.push({ lines: add, class: DIFF_ADD });
	if (remove.length) overlays.push({ lines: remove, class: DIFF_REMOVE });
	return { source: lines.join('\n'), overlays };
}

type Marker = '+++' | '---';

const TWOSLASH_CUTS: readonly string[] = [
	'---cut---',
	'---cut-before---',
	'---cut-after---',
	'---cut-start---',
	'---cut-end---'
];

const BLANK_RE = /\s/;
const PLUS = 43;
const MINUS = 45;

type Line = { end: number; first: number; last: number };

const BEFORE_ANY_LINE: Line = { end: -1, first: -1, last: -1 };

function line_of(src: string, i: number): Line {
	const bol = src.lastIndexOf('\n', i - 1) + 1;
	let end = src.indexOf('\n', i);
	if (end === -1) end = src.length;
	let first = bol;
	while (first < end && BLANK_RE.test(src[first]!)) first++;
	let last = end - 1;
	while (last >= first && BLANK_RE.test(src[last]!)) last--;
	return { end, first, last };
}

/** `+++added+++` and `---removed---` pairs: the delimiters taken out, what each pair held classed.
 *  @heisenbench linear in source */
export function take_inline_marks(
	source: string,
	classes: { add: string; remove: string }
): Marked {
	const found: Array<{ at: number; m: Marker }> = [];
	let line = BEFORE_ANY_LINE;
	for (let i = 0; i < source.length - 2; i++) {
		const c = source.charCodeAt(i);
		if (c !== PLUS && c !== MINUS) continue;
		if (source.charCodeAt(i + 1) !== c || source.charCodeAt(i + 2) !== c) continue;
		const m: Marker = c === PLUS ? '+++' : '---';
		if (m === '---') {
			if (i > line.end) line = line_of(source, i);
			if (line.first === i && line.last === i + 2) continue;
			const cut = TWOSLASH_CUTS.find((c) => source.startsWith(c, i));
			if (cut !== undefined) {
				i += cut.length - 1;
				continue;
			}
		}
		found.push({ at: i, m });
		i += 2;
	}
	if (found.length < 2) return { source, overlays: [] };
	let out = '';
	let last = 0;
	const overlays: Overlays = [];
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
