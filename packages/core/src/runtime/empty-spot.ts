import type { Life } from '@ogygia/machine';
import type { Box, Reach } from './region-reach.ts';
import { drawn_box } from './region-box.ts';

const NONE: readonly Element[] = [];
const LISTEN: AddEventListenerOptions = { capture: true, passive: true };
const MOVES: MutationObserverInit = { childList: true, attributes: true };

type Edge = { box: Box; by: Element } | null;
type Watched = { on?: boolean; by: readonly Element[] };
type Memo = [before: Map<Node, Edge>, after: Map<Node, Edge>];

/** The viewport watch an instance places empty regions for. */
export interface Watch {
	readonly owner: Life;
	readonly margin: string;
	readonly heard: ReadonlyMap<Element, unknown>;
	/** How far a walk of a region's pieces reads. */
	readonly reach: Reach;
	resettle(el: Element): void;
	/** An IntersectionObserver on the watch's root margin calling `again` (null without one). */
	observer(again: () => void): IntersectionObserver | null;
}

/** Places the regions with nothing in them and no box that one viewport watch (one root margin)
 *  meets, loaded on the first. A region's spot runs from the nearest thing drawn before it to the
 *  nearest thing drawn after it; it is measured again on every scroll (nested scrollers too) and
 *  resize, and whenever those neighbours cross the screen, change size or move, at most once a
 *  frame. A region is let go once the watch no longer hears it or something is put in it. */
export class Spots {
	readonly #watch: Watch;
	readonly #life: Life;
	readonly #watched = new Map<Element, Watched>();
	readonly #io: IntersectionObserver | null;
	readonly #ro: ResizeObserver | null;
	readonly #mo: MutationObserver;
	#listening: Life | null = null;
	#queued = false;

	constructor(watch: Watch) {
		this.#watch = watch;
		const life = (this.#life = watch.owner);
		const again = () => this.#queue();
		const io = watch.observer(again);
		this.#io = io && life.watch(io);
		this.#ro = typeof ResizeObserver === 'undefined' ? null : life.watch(new ResizeObserver(again));
		this.#mo = life.watch(new MutationObserver(again));
	}

	/** Is `el`'s spot on screen (undefined until it is first measured, at the next frame)? Watches
	 *  it from here on. */
	on(el: Element): boolean | undefined {
		const known = this.#watched.get(el);
		if (known) return known.on;
		this.#watched.set(el, { by: NONE });
		this.#listen();
		this.#queue();
		return undefined;
	}

	#queue(): void {
		if (this.#queued) return;
		this.#queued = true;
		this.#life.later(() => {
			this.#queued = false;
			this.#measure();
		}, 'frame');
	}

	#measure(): void {
		let moved = false;
		const memo: Memo = [new Map(), new Map()];
		for (const [el, w] of Array.from(this.#watched)) {
			if (!this.#watch.heard.has(el) || el.firstChild || !el.isConnected) {
				this.#watched.delete(el);
				moved = true;
				continue;
			}
			const { on, by } = place(el, this.#watch, memo);
			if (by.length !== w.by.length || by.some((b, i) => b !== w.by[i])) {
				w.by = by;
				moved = true;
			}
			if (on === w.on) continue;
			w.on = on;
			this.#watch.resettle(el);
		}
		if (moved) this.#rewire();
		this.#listen();
	}

	#rewire(): void {
		this.#io?.disconnect();
		this.#ro?.disconnect();
		this.#mo.disconnect();
		for (const [el, w] of this.#watched) {
			for (const b of w.by) {
				this.#io?.observe(b);
				this.#ro?.observe(b);
			}
			for (
				let n: Node | null = el.parentNode;
				n;
				n = n.nodeType === 11 ? (n as ShadowRoot).host : n.parentNode
			)
				this.#mo.observe(n, MOVES);
		}
	}

	// @why IntersectionObserver reports only when an element crosses the screen's edge, and a jump (an anchor, a scroll restore) can carry both of an empty region's neighbours past the screen with its spot left on it, so while one is watched every scroll and resize measures the spot again (test: test/browser/region-box.test.ts › an empty region in a tall gap between two lines wakes when a jump lands in the gap (#2722))
	#listen(): void {
		if (this.#watched.size && !this.#listening) {
			const life = (this.#listening = this.#life.child());
			const heard = () => this.#queue();
			life.listen(window, 'scroll', heard, LISTEN);
			life.listen(window, 'resize', heard, LISTEN);
		} else if (!this.#watched.size && this.#listening) {
			this.#listening.close();
			this.#listening = null;
		}
	}
}

function place(el: Element, watch: Watch, memo: Memo): { on: boolean; by: readonly Element[] } {
	let top: Element = el;
	let holder = up(el);
	while (holder && getComputedStyle(holder).display === 'contents') {
		top = holder;
		holder = up(holder);
	}
	if (!holder) return { on: false, by: NONE };
	if (!shown(el, holder, top)) return { on: false, by: [holder] };
	const before = edge(el, true, memo, watch.reach);
	const after = edge(el, false, memo, watch.reach);
	const by = [...new Set([before?.by ?? holder, after?.by ?? holder])];
	const h = holder.getBoundingClientRect();
	const a = before ? before.box.bottom : -Infinity;
	const b = after ? after.box.top : Infinity;
	const box = clip(
		{ top: Math.min(a, b), bottom: Math.max(a, b), left: h.left, right: h.right },
		holder
	);
	return { on: box !== null && meets(box, grown(watch.margin)), by };
}

// @why a run of N empty regions side by side would each walk past the others, N² steps, so within one measure the edge each walk finds is kept for every empty node it passed (test: test/browser/region-box.test.ts › a run of empty regions side by side reads each sibling's box once per settle (#2722))
function edge(el: Element, back: boolean, [before, after]: Memo, reach: Reach): Edge {
	const memo = back ? before : after;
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
			const box = drawn(s, range, reach);
			if (box) {
				found = { box, by: stand_in(s, back, reach, reach.depth) ?? boxed_above(s) };
				break walk;
			}
			passed.push(s);
		}
	for (const p of passed) memo.set(p, found);
	return found;
}

// @why checkVisibility() is false for every display: contents element, and a closed details renders only its summary, so an empty region's visibility is read from its own style, its holder and the details it sits in (test: test/browser/region-box.test.ts › an empty region on screen stays asleep while not rendered or not visible: closed details, a visibility:hidden parent, display:none, a display:none parent, a div in closed details (#2722))
function shown(el: Element, holder: Element, top: Element): boolean {
	const css = getComputedStyle(el);
	if (css.display === 'none' || css.visibility !== 'visible') return false;
	if (typeof holder.checkVisibility === 'function' && !holder.checkVisibility()) return false;
	return !(
		holder.localName === 'details' &&
		!(holder as HTMLDetailsElement).open &&
		top !== holder.querySelector(':scope > summary')
	);
}

function drawn(n: Node, range: Range, reach: Reach): Box | null {
	if (n.nodeType === 1) {
		const b = drawn_box(n as Element, reach, reach.depth, true);
		return b && !(b.past && b.bottom === b.top && b.right === b.left) ? b : null;
	}
	if (n.nodeType !== 3 || !/\S/.test((n as Text).data)) return null;
	range.selectNodeContents(n);
	const r = range.getBoundingClientRect();
	return r.width > 0 || r.height > 0 ? r : null;
}

function stand_in(n: Node, back: boolean, reach: Reach, depth: number): Element | null {
	if (n.nodeType !== 1) return null;
	const e = n as Element;
	if (/^(fixed|absolute|sticky)$/.test(getComputedStyle(e).position)) return null;
	if (e.getClientRects().length) return e;
	if (depth === 0) return null;
	const kids = reach.pieces(e, reach.budget);
	if (back) kids.reverse();
	for (const k of kids) {
		const s = stand_in(k, back, reach, depth - 1);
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

function up(n: Element): Element | null {
	return n.parentElement ?? (n.parentNode as ShadowRoot | null)?.host ?? null;
}

function meets(a: Box, b: Box): boolean {
	return a.top <= b.bottom && a.bottom >= b.top && a.left <= b.right && a.right >= b.left;
}
