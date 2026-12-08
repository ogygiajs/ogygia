import { tasks, type Life } from '@ogygia/machine';
import { REACH, type Box } from './region-reach.ts';
import { drawn_box } from './region-box.ts';
import { up } from './viewport.ts';

const { depth: DEPTH, budget: BUDGET, pieces } = REACH;
const NONE: readonly Element[] = [];
const LISTEN: AddEventListenerOptions = { capture: true, passive: true };

type Edge = { box: Box; by: Element } | null;

/** Where a region with nothing in it and no box lies, loaded on the first such region a watch meets:
 *  its spot runs from the nearest thing drawn before it to the nearest thing drawn after it. */
export class Spots {
	#before: Map<Node, Edge> | null = null;
	#after: Map<Node, Edge> | null = null;

	/** Is the spot of `el` on screen (the window grown by `margin`, clipped by every scroller above
	 *  it), and which elements bound it (`by`, to watch)? */
	place(el: Element, margin: string): { on: boolean; by: readonly Element[] } {
		let top: Element = el;
		let holder = up(el);
		while (holder && getComputedStyle(holder).display === 'contents') {
			top = holder;
			holder = up(holder);
		}
		if (!holder) return { on: false, by: NONE };
		if (!shown(el, holder, top)) return { on: false, by: [holder] };
		const before = this.#edge(el, true);
		const after = this.#edge(el, false);
		const by = [...new Set([before?.by ?? holder, after?.by ?? holder])];
		const h = holder.getBoundingClientRect();
		const a = before ? before.box.bottom : -Infinity;
		const b = after ? after.box.top : Infinity;
		const box = clip(
			{ top: Math.min(a, b), bottom: Math.max(a, b), left: h.left, right: h.right },
			holder
		);
		return { on: box !== null && meets(box, grown(margin)), by };
	}

	/** Calls `moved` once a frame after any scroll (nested scrollers too) or resize, until `life`
	 *  closes. */
	follow(life: Life, moved: () => void): void {
		let queued = false;
		const heard = () => {
			if (queued) return;
			queued = true;
			life.later(() => {
				queued = false;
				moved();
			}, 'frame');
		};
		life.listen(window, 'scroll', heard, LISTEN);
		life.listen(window, 'resize', heard, LISTEN);
	}

	// @why a run of N empty regions side by side would each walk past the others, N² steps, so the edge each walk finds is kept for every empty node it passed until the current task ends (test: test/browser/region-box.test.ts › a run of empty regions side by side reads each sibling's box once per settle (#2722))
	#edge(el: Element, back: boolean): Edge {
		if (!this.#before) {
			this.#before = new Map();
			this.#after = new Map();
			tasks.micro(() => {
				this.#before = this.#after = null;
			});
		}
		const memo = back ? this.#before : this.#after!;
		const known = memo.get(el);
		if (known !== undefined) return known;
		const passed: Node[] = [el];
		const range = el.ownerDocument.createRange();
		let found: Edge = null;
		walk: for (
			let n: Node | null = el;
			n && n.nodeType === 1;
			n = n.parentNode?.nodeType === 11 ? (n.parentNode as ShadowRoot).host : n.parentNode
		)
			for (
				let s = back ? n.previousSibling : n.nextSibling;
				s;
				s = back ? s.previousSibling : s.nextSibling
			) {
				const seen = memo.get(s);
				if (seen !== undefined) {
					found = seen;
					break walk;
				}
				const box = drawn(s, range);
				if (box) {
					found = { box, by: stand_in(s, back) ?? boxed_above(s) };
					break walk;
				}
				passed.push(s);
			}
		for (const p of passed) memo.set(p, found);
		return found;
	}
}

// @why checkVisibility() is false for every display: contents element, and a closed details renders only its summary, so an empty region's visibility is read from its own style, its holder and the details it sits in (test: test/browser/region-box.test.ts › an empty region on screen stays asleep while not rendered or not visible: closed details, a visibility:hidden parent, display:none, a display:none parent, a div in closed details (#2722))
function shown(el: Element, holder: Element, top: Element): boolean {
	if (getComputedStyle(el).visibility !== 'visible') return false;
	if (typeof holder.checkVisibility === 'function' && !holder.checkVisibility()) return false;
	return !(
		holder.localName === 'details' &&
		!(holder as HTMLDetailsElement).open &&
		top !== holder.querySelector(':scope > summary')
	);
}

function drawn(n: Node, range: Range): Box | null {
	if (n.nodeType === 1) {
		const b = drawn_box(n as Element, REACH, DEPTH, true);
		return b && !(b.past && b.bottom === b.top && b.right === b.left) ? b : null;
	}
	if (n.nodeType !== 3 || !/\S/.test((n as Text).data)) return null;
	range.selectNodeContents(n);
	const r = range.getBoundingClientRect();
	return r.width > 0 || r.height > 0 ? r : null;
}

function stand_in(n: Node, back: boolean, depth: number = DEPTH): Element | null {
	if (n.nodeType !== 1) return null;
	const e = n as Element;
	if (/^(fixed|absolute|sticky)$/.test(getComputedStyle(e).position)) return null;
	if (e.getClientRects().length) return e;
	if (depth === 0) return null;
	const kids = pieces(e, BUDGET);
	if (back) kids.reverse();
	for (const k of kids) {
		const s = stand_in(k, back, depth - 1);
		if (s) return s;
	}
	return null;
}

function boxed_above(n: Node): Element {
	let a: Element = n.parentElement ?? n.ownerDocument!.documentElement;
	for (let p = up(a); p && getComputedStyle(a).display === 'contents'; p = up(a)) a = p;
	return a;
}

// @why IntersectionObserver clips a target by every scroller above it, so a spot inside a scroller is on screen only where the scroller shows it (test: test/browser/region-box.test.ts › an empty region in a scroller wakes when the scroller jumps to it, and not while the scroller hides it (#2722))
function clip(box: Box, from: Element): Box | null {
	let b = box;
	const root = from.ownerDocument.documentElement;
	for (let a: Element | null = from; a && a !== root; a = up(a)) {
		const css = getComputedStyle(a);
		const x = css.overflowX !== 'visible';
		const y = css.overflowY !== 'visible';
		if (!x && !y) continue;
		const r = a.getBoundingClientRect();
		b = {
			top: y ? Math.max(b.top, r.top) : b.top,
			bottom: y ? Math.min(b.bottom, r.bottom) : b.bottom,
			left: x ? Math.max(b.left, r.left) : b.left,
			right: x ? Math.min(b.right, r.right) : b.right
		};
		if (b.top > b.bottom || b.left > b.right) return null;
	}
	return b;
}

function grown(margin: string): Box {
	const w = innerWidth;
	const h = innerHeight;
	const [top, right = top, bottom = top, left = right] = margin.trim().split(/\s+/);
	const px = (v: string, of: number) =>
		v.endsWith('%') ? (parseFloat(v) / 100) * of : parseFloat(v) || 0;
	return {
		top: -px(top, h),
		right: w + px(right, w),
		bottom: h + px(bottom, h),
		left: -px(left, w)
	};
}

function meets(a: Box, b: Box): boolean {
	return a.top <= b.bottom && a.bottom >= b.top && a.left <= b.right && a.right >= b.left;
}
