import { escapeAttr } from '@ogygia/core/plugin/utils';
import { MarkupCursor, OpenElements, visit_attrs } from '@ogygia/core/internal/instruments';
import { attr_cuts, decode, drop_to, HTML_SPACE, near, VOID, type AttrCut } from './reversible.ts';
import { matcher, RAW_TEXT } from './scan.ts';
import type { ElementRewrite } from './types.ts';

/** A compiled `hold`: the test, and whether it asks if the element is restored (a function may:
 *  only then are a candidate's attributes read). */
export interface Holds {
	test: (name: string, el: { readonly restored: boolean }) => boolean;
	asks: boolean;
}

const NOT_ASKED = { restored: false } as const;

export function holds(spec: NonNullable<ElementRewrite['hold']>): Holds {
	if (typeof spec === 'function') return { test: spec, asks: true };
	const m = matcher(spec);
	return { test: (name) => m.test(name), asks: false };
}

function carries_og_h(html: string, ne: number): boolean {
	let found = false;
	visit_attrs(html, ne, (ns, ne_) => {
		if (!found && ne_ - ns === 4 && html.slice(ns, ne_).toLowerCase() === 'og-h') found = true;
	});
	return found;
}

/** The mark a held element is swapped for: `<og-held og-i="N"></og-held>`. */
export const HELD = 'og-held';
const HELD_INDEX = 'og-i';

const ATTR_NAME = /^[a-zA-Z_][\w.:-]*$/;
const ATTR_DENY = /^(on|og-|ogygia-|data-og-|data-ogygia-|shadowroot|xmlns)|^is$/;

/** Why a render may not write the attribute `name` (on a sheet's tag, on a held mark), or `null`:
 *  a name that is not plain, a handler, ogygia's marks, and what changes what the tag is. */
export function refused_attr(name: string, on: string): string | null {
	if (!ATTR_NAME.test(name))
		return `${on}'s attribute name ${JSON.stringify(name)} is not a plain attribute name`;
	if (ATTR_DENY.test(name.toLowerCase()))
		return `${on} cannot carry the attribute ${JSON.stringify(name)}: ogygia's marks, handlers and what changes the tag are refused`;
	return null;
}

/** One held part: a held element (`content: false`) or the children of an element that holds its
 *  content. */
export interface HeldPart {
	content: boolean;
	html: string;
}

/** A matched element with its held parts swapped for marks: the html `render` gets, and each held
 *  part by its `og-i`. */
export interface Held {
	html: string;
	parts: readonly HeldPart[];
}

const HOLDER = 'og-hc';
const HOLDER_IN = /og-hc/i;
const MARK_END = new RegExp(`^</og-held${HTML_SPACE.source}*>`, 'i');

/** Why a matched element's held parts could not be taken out: a `hold` or `holdContent` test threw
 *  (`rewrite_element_failed`), or a held element never closes, so what it holds has no end
 *  (`rewrite_held_unclosed`). */
export interface HoldFailed {
	code: 'rewrite_element_failed' | 'rewrite_held_unclosed';
	error: string;
}

function asked(h: Holds | null, name: string, el: { readonly restored: boolean }): boolean {
	return h !== null && h.test(name, el);
}

function threw(test: 'hold' | 'holdContent', name: string, thrown: unknown): HoldFailed {
	const why = thrown instanceof Error ? thrown.message : String(thrown);
	return { code: 'rewrite_element_failed', error: `its ${test} test threw on <${name}>: ${why}` };
}

interface Holding {
	name: string;
	start: number;
	ne: number;
	end: number;
	content: number;
	height: number;
	doubts: number;
}

function open_held(at: MarkupCursor, content: number): Holding {
	return {
		name: at.name,
		start: at.start,
		ne: at.ne,
		end: at.end,
		content,
		height: at.open.height,
		doubts: at.open.doubts
	};
}

function unclosed(held: Holding): HoldFailed {
	return {
		code: 'rewrite_held_unclosed',
		error: `the <${held.name}> it ${held.content === -1 ? 'holds' : 'holds the content of'} has no end tag of its own`
	};
}

/** Swap each outermost element `hold` takes inside the element `html` opens with (never that
 *  element itself) for a mark, and the children of each outermost one `content` takes for a mark
 *  inside it (the element named by `og-hc`), numbered from 0 together. `null` when there is none.
 *  `context` and `form`: the page around it, as a scan's span has them. */
export function hold_out(
	html: string,
	hold: Holds | null,
	content: Holds | null,
	context: readonly string[] = [],
	form = false
): Held | HoldFailed | null {
	const out: string[] = [];
	const parts: HeldPart[] = [];
	let pos = 0;
	let root = true;
	let held: Holding | null = null;
	const mark = (n: number) => `<${HELD} ${HELD_INDEX}="${n}"></${HELD}>`;
	for (const at = new MarkupCursor(html, new OpenElements(context, form)); at.next();) {
		if (held !== null && (at.open.unsure !== '' || at.open.doubts !== held.doubts) && at.kind !== 0)
			return {
				code: 'rewrite_element_failed',
				error: `the browser may build the <${held.name}> it holds differently from ogygia, at ${near(html, at.end)}: ${at.open.unsure || at.open.doubt_why}`
			};
		if (at.kind === 1) {
			const name = at.name;
			const closed = !at.open.pushed;
			if (root) {
				root = false;
				continue;
			}
			if (held !== null) {
				if (at.open.cut < held.height) return unclosed(held);
				continue;
			}
			const el = hold?.asks || content?.asks ? { restored: carries_og_h(html, at.ne) } : NOT_ASKED;
			let takes: 'hold' | 'content' | null = null;
			try {
				if (asked(hold, name, el)) takes = 'hold';
			} catch (thrown) {
				return threw('hold', name, thrown);
			}
			try {
				if (takes === null && !closed && !RAW_TEXT.has(name) && asked(content, name, el))
					takes = 'content';
			} catch (thrown) {
				return threw('holdContent', name, thrown);
			}
			if (takes === 'hold') {
				if (closed) {
					out.push(html.slice(pos, at.start), mark(parts.length));
					parts.push({ content: false, html: html.slice(at.start, at.end) });
					pos = at.end;
				} else held = open_held(at, -1);
			} else if (takes === 'content') {
				held = open_held(at, parts.length);
				parts.push({ content: true, html: '' });
			}
		} else if (at.kind === 2) {
			const name = at.name;
			if (held !== null) {
				const height = at.open.height;
				if (height >= held.height) continue;
				if (height !== held.height - 1 || name !== held.name) return unclosed(held);
				if (held.content === -1) {
					out.push(html.slice(pos, held.start), mark(parts.length));
					parts.push({ content: false, html: html.slice(held.start, at.end) });
					pos = at.end;
				} else {
					const n = held.content;
					out.push(
						html.slice(pos, held.ne),
						` ${HOLDER}="${n}"`,
						html.slice(held.ne, held.end),
						mark(n)
					);
					parts[n].html = html.slice(held.end, at.start);
					pos = at.start;
				}
				held = null;
			}
		}
	}
	if (held !== null) return unclosed(held);
	if (!parts.length) return null;
	out.push(html.slice(pos));
	return { html: out.join(''), parts };
}

/** What putting the held parts back gave: the HTML, or why it could not. `lost`: a mark or a
 *  holding element was dropped, repeated or unknown (`rewrite_held_lost`); otherwise a mark carried
 *  an attribute ogygia refuses. */
export type PutBack = { ok: true; html: string } | { ok: false; lost: boolean; error: string };

interface MarkAttr {
	name: string;
	value: string;
}

interface Edit {
	from: number;
	to: number;
	text: string;
}

const lost = (error: string): PutBack => ({ ok: false, lost: true, error });

function mark_attrs(html: string, ne: number) {
	let index: string | null = null;
	let holder: ({ value: string } & AttrCut) | null = null;
	const attrs: MarkAttr[] = [];
	const seen = new Set<string>();
	visit_attrs(html, ne, (ns, ne_, vs, ve, vq) => {
		const name = html.slice(ns, ne_);
		const lower = name.toLowerCase();
		if (seen.has(lower)) return;
		seen.add(lower);
		const value = vq === -1 ? '' : decode(html.slice(vs, ve));
		if (lower === HELD_INDEX) index = value;
		else if (lower === HOLDER) {
			let end = ne_;
			if (vq !== -1) end = vq === 0 ? ve : ve + 1;
			holder = { value, ...attr_cuts(html, ne, [{ start: ns, end }])[0] };
		} else attrs.push({ name, value });
	});
	return { index, holder, attrs } as {
		index: string | null;
		holder: ({ value: string } & AttrCut) | null;
		attrs: MarkAttr[];
	};
}

const part_index = (value: string | null, parts: readonly HeldPart[]): number =>
	value !== null && /^\d+$/.test(value) && Number(value) < parts.length ? Number(value) : -1;

/** Put each held element back where `html` (a render's output) has its mark, with the attributes
 *  the render wrote on the mark, and each held content back into the element that held it: in
 *  place of its mark when the mark is still that element's child, else at the element's start
 *  (the moved mark goes). */
export function hold_in(html: string, parts: readonly HeldPart[]): PutBack {
	const edits: Edit[] = [];
	const placed = new Uint8Array(parts.length);
	const holders: number[] = Array.from({ length: parts.length }, () => -1);
	const moved: number[] = [];
	const holds_at: number[] = [];
	const any_content = parts.some((p) => p.content) || HOLDER_IN.test(html);
	let mark_end = -1;
	for (const at = new MarkupCursor(html); at.next();) {
		if (at.kind === 2) {
			drop_to(holds_at, at.open.cut);
			if (at.name === HELD) {
				if (at.start !== mark_end)
					return {
						ok: false,
						lost: false,
						error: `the render wrote an </${HELD}> that closes no mark`
					};
				edits.push({ from: at.start, to: at.end, text: '' });
			}
			continue;
		}
		if (at.kind !== 1) continue;
		drop_to(holds_at, at.open.cut);
		const parent_holds = holds_at.length === 0 ? -1 : holds_at[holds_at.length - 1];
		const name = at.name;
		if (at.open.pushed) holds_at.push(name === HELD ? parent_holds : -1);
		if (name !== HELD) {
			let holds = -1;
			const self = html.charCodeAt(at.end - 2) === 47;
			if (any_content) {
				const { holder } = mark_attrs(html, at.ne);
				if (holder !== null) {
					holds = part_index(holder.value, parts);
					if (holds === -1 || !parts[holds].content)
						return lost(
							`it holds a holder ogygia did not make (${HOLDER}=${JSON.stringify(holder.value)})`
						);
					if (holders[holds] !== -1)
						return lost(`the render wrote the holder of held content ${holds} more than once`);
					if (self || VOID.has(name))
						return lost(
							`the render closed the element that holds content ${holds} on itself: its content has no place in it`
						);
					holders[holds] = at.end;
					edits.push({ from: holder.from, to: holder.to, text: holder.text });
				}
			}
			if (at.open.pushed) holds_at[holds_at.length - 1] = holds;
			continue;
		}
		const { index, holder, attrs } = mark_attrs(html, at.ne);
		const n = part_index(index, parts);
		if (n === -1)
			return lost(
				`the render wrote a held mark ogygia did not make (${HELD_INDEX}=${JSON.stringify(index ?? '')})`
			);
		if (placed[n]) return lost(`the render wrote held mark ${n} more than once`);
		placed[n] = 1;
		let body = at.end;
		while (body < html.length && HTML_SPACE.test(html[body])) body++;
		if (MARK_END.test(html.slice(body, body + 16))) mark_end = body;
		else if (html.charCodeAt(at.end - 2) === 47) body = at.end;
		else
			return {
				ok: false,
				lost: false,
				error: `held mark ${n} must stay empty: the render wrote into it`
			};
		if (holder !== null)
			return {
				ok: false,
				lost: false,
				error: `held mark ${n} cannot carry the attribute "${HOLDER}": ogygia's marks are refused`
			};
		for (const a of attrs) {
			const refused = refused_attr(a.name, `held mark ${n}`);
			if (refused) return { ok: false, lost: false, error: refused };
		}
		const part = parts[n];
		if (!part.content) {
			edits.push({
				from: at.start,
				to: body,
				text: attrs.length ? with_attrs(part.html, attrs) : part.html
			});
			continue;
		}
		if (attrs.length)
			return {
				ok: false,
				lost: false,
				error: `held mark ${n} stands for content, which goes back into its own element: it carries no attributes`
			};
		const home = parent_holds === n;
		edits.push({ from: at.start, to: body, text: home ? part.html : '' });
		if (!home) moved.push(n);
	}
	for (let n = 0; n < parts.length; n++) {
		if (!placed[n]) return lost(`the render dropped held mark ${n}`);
		if (parts[n].content && holders[n] === -1)
			return lost(`the render dropped the element that holds content ${n}`);
	}
	for (const n of moved) edits.push({ from: holders[n], to: holders[n], text: parts[n].html });
	edits.sort((a, b) => a.from - b.from || a.to - b.to);
	const out: string[] = [];
	let pos = 0;
	for (const e of edits) {
		out.push(html.slice(pos, e.from), e.text);
		pos = e.to;
	}
	out.push(html.slice(pos));
	return { ok: true, html: out.join('') };
}

function with_attrs(part: string, attrs: readonly MarkAttr[]): string {
	const at = new MarkupCursor(part);
	if (!at.next() || at.kind !== 1) return part;
	const names = new Set(attrs.map((a) => a.name.toLowerCase()));
	const own = new Map<string, string>();
	const spans: { start: number; end: number }[] = [];
	let last = at.ne;
	visit_attrs(part, at.ne, (ns, ne, vs, ve, vq) => {
		let end = ne;
		if (vq !== -1) end = vq === 0 ? ve : ve + 1;
		last = end;
		const lower = part.slice(ns, ne).toLowerCase();
		if (!names.has(lower)) return;
		if (!own.has(lower)) own.set(lower, vq === -1 ? '' : decode(part.slice(vs, ve)));
		spans.push({ start: ns, end });
	});
	const pieces: string[] = [];
	let pos = 0;
	for (const c of attr_cuts(part, at.ne, spans)) {
		pieces.push(part.slice(pos, c.from), c.text);
		pos = c.to;
	}
	pieces.push(part.slice(pos, last));
	for (const a of attrs) {
		const lower = a.name.toLowerCase();
		const mine = own.get(lower);
		let value = a.value;
		if (lower === 'class' && mine !== undefined) {
			const tokens = mine.split(HTML_SPACE).filter(Boolean);
			for (const t of a.value.split(HTML_SPACE)) if (t && !tokens.includes(t)) tokens.push(t);
			value = tokens.join(' ');
		}
		pieces.push(` ${a.name}="${escapeAttr(value)}"`);
	}
	pieces.push(part.slice(last));
	return pieces.join('');
}
