import { escapeAttr } from '@ogygia/core/plugin/utils';
import { MarkupCursor, visit_attrs } from '@ogygia/core/internal/instruments';
import { decode, tag_name, VOID } from './reversible.ts';
import { matcher } from './scan.ts';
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

/** A matched element with its held elements swapped for marks: the html `render` gets, and each
 *  held element's markup by its `og-i`. */
export interface Held {
	html: string;
	parts: readonly string[];
}

/** Swap each outermost element `hold` takes inside the element `html` opens with (never that
 *  element itself) for a mark, numbered from 0. `null` when there is none. */
export function hold_out(html: string, hold: Holds): Held | null {
	const out: string[] = [];
	const parts: string[] = [];
	let pos = 0;
	let root = true;
	let foreign = 0;
	let held: { name: string; start: number; depth: number } | null = null;
	const take = (start: number, end: number) => {
		out.push(html.slice(pos, start), `<${HELD} ${HELD_INDEX}="${parts.length}"></${HELD}>`);
		parts.push(html.slice(start, end));
		pos = end;
	};
	for (const at = new MarkupCursor(html); at.next();) {
		if (at.kind === 1) {
			const name = tag_name(html, at.start + 1, at.ne);
			const self = html.charCodeAt(at.end - 2) === 47;
			const closed = VOID.has(name) || (self && foreign > 0);
			if (root) {
				root = false;
				continue;
			}
			if (held !== null) {
				if (name === held.name && !closed) held.depth++;
				continue;
			}
			if (hold.test(name, hold.asks ? { restored: carries_og_h(html, at.ne) } : NOT_ASKED)) {
				if (closed) take(at.start, at.end);
				else held = { name, start: at.start, depth: 1 };
				continue;
			}
			if ((name === 'svg' || name === 'math') && !self) foreign++;
		} else if (at.kind === 2) {
			const name = tag_name(html, at.start + 2, at.ne);
			if (held !== null) {
				if (name === held.name && --held.depth === 0) {
					take(held.start, at.end);
					held = null;
				}
				continue;
			}
			if ((name === 'svg' || name === 'math') && foreign > 0) foreign--;
		}
	}
	if (!parts.length) return null;
	out.push(html.slice(pos));
	return { html: out.join(''), parts };
}

/** What putting the held elements back gave: the HTML, or why it could not. `lost`: a mark was
 *  dropped, repeated or unknown (`rewrite_held_lost`); otherwise the mark carried an attribute
 *  ogygia refuses. */
export type PutBack = { ok: true; html: string } | { ok: false; lost: boolean; error: string };

interface MarkAttr {
	name: string;
	value: string;
}

/** Put each held element back where `html` (a render's output) has its mark, with the attributes
 *  the render wrote on the mark. */
export function hold_in(html: string, parts: readonly string[]): PutBack {
	const out: string[] = [];
	const placed = new Uint8Array(parts.length);
	let pos = 0;
	for (const at = new MarkupCursor(html); at.next();) {
		if (at.kind !== 1 && at.kind !== 2) continue;
		if (tag_name(html, at.start + at.kind, at.ne) !== HELD) continue;
		out.push(html.slice(pos, at.start));
		pos = at.end;
		if (at.kind === 2) continue;
		let index = '';
		let has_index = false;
		const attrs: MarkAttr[] = [];
		const seen = new Set<string>();
		visit_attrs(html, at.ne, (ns, ne, vs, ve, vq) => {
			const name = html.slice(ns, ne);
			const lower = name.toLowerCase();
			if (seen.has(lower)) return;
			seen.add(lower);
			const value = vq === -1 ? '' : decode(html.slice(vs, ve));
			if (lower === HELD_INDEX) {
				index = value;
				has_index = true;
			} else attrs.push({ name, value });
		});
		const n = has_index && /^\d+$/.test(index) ? Number(index) : -1;
		if (n < 0 || n >= parts.length)
			return {
				ok: false,
				lost: true,
				error: `the render wrote a held mark ogygia did not make (${HELD_INDEX}=${JSON.stringify(index)})`
			};
		if (placed[n])
			return { ok: false, lost: true, error: `the render wrote held mark ${n} more than once` };
		placed[n] = 1;
		for (const a of attrs) {
			const refused = refused_attr(a.name, `held mark ${n}`);
			if (refused) return { ok: false, lost: false, error: refused };
		}
		out.push(attrs.length ? with_attrs(parts[n], attrs) : parts[n]);
	}
	for (let n = 0; n < parts.length; n++)
		if (!placed[n]) return { ok: false, lost: true, error: `the render dropped held mark ${n}` };
	out.push(html.slice(pos));
	return { ok: true, html: out.join('') };
}

/** `part`'s first start tag with `attrs` written on it: each replaces the tag's own, except
 *  `class`, whose tokens are joined. */
function with_attrs(part: string, attrs: readonly MarkAttr[]): string {
	const at = new MarkupCursor(part);
	if (!at.next() || at.kind !== 1) return part;
	const names = new Set(attrs.map((a) => a.name.toLowerCase()));
	const own = new Map<string, string>();
	const cut: { from: number; to: number }[] = [];
	let last = at.ne;
	visit_attrs(part, at.ne, (ns, ne, vs, ve, vq) => {
		let end = ne;
		if (vq !== -1) end = vq === 0 ? ve : ve + 1;
		last = end;
		const lower = part.slice(ns, ne).toLowerCase();
		if (!names.has(lower)) return;
		if (!own.has(lower)) own.set(lower, vq === -1 ? '' : decode(part.slice(vs, ve)));
		let from = ns;
		while (from > at.ne && /\s/.test(part[from - 1])) from--;
		cut.push({ from, to: end });
	});
	const pieces: string[] = [];
	let pos = 0;
	for (const c of cut) {
		pieces.push(part.slice(pos, c.from));
		pos = c.to;
	}
	pieces.push(part.slice(pos, last));
	for (const a of attrs) {
		const lower = a.name.toLowerCase();
		const mine = own.get(lower);
		let value = a.value;
		if (lower === 'class' && mine !== undefined) {
			const tokens = mine.split(/\s+/).filter(Boolean);
			for (const t of a.value.split(/\s+/)) if (t && !tokens.includes(t)) tokens.push(t);
			value = tokens.join(' ');
		}
		pieces.push(` ${a.name}="${escapeAttr(value)}"`);
	}
	pieces.push(part.slice(last));
	return pieces.join('');
}
