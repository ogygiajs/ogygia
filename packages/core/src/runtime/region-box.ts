import type { Reach } from './region-reach.ts';

/** Where an element lies on the page, in viewport pixels. */
export type Box = {
	top: number;
	bottom: number;
	left: number;
	right: number;
	/** Some of it lies past the walk's reach and may draw anywhere: count it as on screen. */
	past?: boolean;
};

const union = (a: Box | null, b: Box): Box =>
	a
		? {
				top: Math.min(a.top, b.top),
				bottom: Math.max(a.bottom, b.bottom),
				left: Math.min(a.left, b.left),
				right: Math.max(a.right, b.right),
				past: a.past || b.past
			}
		: b;

/** Where `el` draws, in viewport pixels: its own box, or, when it has none of its own (a region,
 *  which the server writes `display: contents`), the box around what its children draw, text
 *  included, read as far as `reach` goes. When something lies past that reach the box says so
 *  (`past`), and it counts as on screen. Null when nothing in it draws. The one reader of where a
 *  region lies: the scroll hold, devtools and the profiler place regions by it. With `flow`, what is out of the page flow (fixed, absolute or sticky) is
 *  left out at every depth, so the box says where the flow is. */
export function drawn_box(
	el: Element,
	reach: Reach,
	depth: number = reach.depth,
	flow: boolean = false,
	left: { n: number } = { n: reach.budget },
	shut: boolean = false
): Box | null {
	if (flow && /^(fixed|absolute|sticky)$/.test(getComputedStyle(el).position)) return null;
	const own = el.getBoundingClientRect();
	if (own.width > 0 && own.height > 0) return own;
	const off = shut || reach.hidden(el);
	const ins = reach.pieces(el, left.n);
	const past = ins.length > left.n || (depth === 0 && ins.length > 0);
	left.n = ins.length > left.n ? 0 : left.n - (depth > 0 ? ins.length : 0);
	let box: Box | null = null;
	let range: Range | null = null;
	let i = 0;
	if (depth > 0 && !past)
		for (let c = el.firstChild; c; c = c.nextSibling) {
			let b: Box | null = null;
			if (c.nodeType === 1) {
				if (c === ins[i]) {
					i++;
					b = drawn_box(c as Element, reach, depth - 1, flow, left, off);
				}
			} else if (c.nodeType === 3 && /\S/.test((c as Text).data)) {
				range ??= el.ownerDocument.createRange();
				range.selectNodeContents(c);
				const r = range.getBoundingClientRect();
				if (r.width > 0 || r.height > 0) b = r;
			}
			if (b) box = union(box, b);
		}
	if (off && !past) return box;
	const at = box ?? (own.width > 0 || own.height > 0 ? own : null);
	if (!past) return at;
	const x = at ?? own;
	return { top: x.top, bottom: x.bottom, left: x.left, right: x.right, past: true };
}
