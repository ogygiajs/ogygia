import { seen, tasks } from '@ogygia/machine';
import { rootLife } from '@ogygia/machine';
import type { Life } from '@ogygia/machine';
import { REACH, type Box } from './region-reach.ts';
import { drawn_box } from './region-box.ts';

type Heard = (on: boolean) => void;
type Seen = { crosses: boolean; w: number; h: number };

const { depth: DEPTH, budget: BUDGET, pieces, hidden, opaque, union } = REACH;
const NONE: readonly Element[] = [];
const SWAPS: MutationObserverInit = { childList: true, characterData: true, subtree: true };
const MOVES: MutationObserverInit = { childList: true, attributes: true };

// @why an element that is `display: contents` reports a 0,0 box, and an out-of-flow child's box is not its parent's (test: test/browser/viewport-agree.test.ts › a visible hole that is display: contents fetches when what it renders is on screen)
function decide(
	el: Element,
	depth: number,
	read: (el: Element) => Seen | undefined,
	left: { n: number },
	shut = false
): boolean | undefined {
	const s = read(el);
	if (!s) return undefined;
	if (s.w > 0 && s.h > 0) return s.crosses;
	// @why a hidden piece's elements are read and observed though they draw nothing, since a class outside the region can show them and only their own observer entries then say so; while hidden they count as unseen, but what the walk can't reach has no such entry, so it counts as on screen, hidden or not (test: test/browser/region-box.test.ts › a region on screen whose hidden piece is shown as display: contents by a class outside the region wakes (#2470 review 10))
	const off = shut || hidden(el);
	// @why a shadow tree changes with no record an observer gets (an upgrade, a shadow root attached later, a slot assigned, a closed root), and generated content is not in the DOM, so a box-less shadow host, custom element, slot or element whose generated content draws counts as on screen; hidden text sends no observer entry when it shows, so it counts too: early, never late (test: test/browser/region-box.test.ts › a region below the screen holding a web component defined after the watch starts, whose shadow root holds a box, wakes by the time it is scrolled to (#2470 review 15))
	if (opaque(el, off)) return true;
	if (off)
		for (let n = el.firstChild; n; n = n.nextSibling)
			if (n.nodeType === 3 && /\S/.test((n as Text).data)) return true;
	const ins = pieces(el, left.n);
	// @why the walk reads a bounded part of a region, and what lies past it may draw anywhere (fixed, or overflowing every box above it), so it counts as on screen: early, never late (test: test/browser/region-box.test.ts › a region holding a tall box five regions deep, overflowing a short box scrolled above the screen, is seen (#2470 review 8))
	if (ins.length > left.n) {
		left.n = 0;
		return true;
	}
	if (depth === 0 && ins.length > 0) return true;
	left.n -= ins.length;
	let pending = false;
	for (const c of ins) {
		const on = decide(c, depth - 1, read, left, off);
		if (on) return true;
		if (on === undefined) pending = true;
	}
	if (pending) return undefined;
	// @why IntersectionObserver sends no new entry when a crossing element with no size grows (an image before it loads), so a crossing piece counts even at zero size: early, never late (test: test/browser/region-box.test.ts › a region on screen whose only piece is an empty element CSS sizes later wakes, by the time it grows (#2470 review 9))
	return !off && s.crosses;
}

function text_box(el: Element, depth: number, read: (el: Element) => Seen | undefined): Box | null {
	let box: Box | null = null;
	for (let n = el.firstChild; n; n = n.nextSibling) {
		let b: Box | null = null;
		if (n.nodeType === 3) {
			if (/\S/.test((n as Text).data)) {
				const range = el.ownerDocument.createRange();
				range.selectNodeContents(n);
				b = range.getBoundingClientRect();
			}
		} else if (n.nodeType === 1 && depth > 0) {
			const s = read(n as Element);
			if (s && !(s.w > 0 || s.h > 0) && !hidden(n as Element))
				b = text_box(n as Element, depth - 1, read);
		}
		if (b) box = union(box, b);
	}
	return box;
}

// @why a region with nothing in it (client-only: the server renders none of it) and no box at all (`display: contents`; an empty element with a zero-width box has a place of its own) draws nothing, so it is placed at its own spot (test: test/browser/region-box.test.ts › an empty region (client-only, nothing rendered on the server), below the fold, wakes once it is scrolled to, not before, and only once (#2722))
function holds_nothing(el: Element): boolean {
	if (pieces(el, 0).length || el.getClientRects().length || hidden(el)) return false;
	for (let n = el.firstChild; n; n = n.nextSibling)
		if (n.nodeType === 3 && /\S/.test((n as Text).data)) return false;
	return true;
}

// @why an empty region lies between what draws before it and what draws after it, at any level up; IntersectionObserver reports when those neighbours cross the screen's edge, so they are watched and the spot is measured on each report; with nothing on one side, the spot runs past the other neighbour to the page's end: early, never late (test: test/browser/region-box.test.ts › two empty regions straight in a tall page wrapper, one at the top and one five screens down: only the top one wakes on load, the other once scrolled to (#2722))
function spot(el: Element): { box: Box | null; by: readonly Element[] } {
	let top: Element = el;
	let holder = up(el);
	while (holder && getComputedStyle(holder).display === 'contents') {
		top = holder;
		holder = up(holder);
	}
	if (!holder) return { box: null, by: NONE };
	if (!shown(el, holder, top)) return { box: null, by: [holder] };
	const before = edge(el, true);
	const after = edge(el, false);
	const h = holder.getBoundingClientRect();
	const by = [...new Set([before?.by ?? holder, after?.by ?? holder])];
	if (!before && !after) return { box: h, by };
	const near = (before ?? after)!.box;
	const box: Box = {
		top: before ? Math.min(before.box.bottom, after ? after.box.top : near.top) : -Infinity,
		bottom: after ? Math.max(after.box.top, before ? before.box.bottom : near.bottom) : Infinity,
		left: Math.min(h.left, near.left),
		right: Math.max(h.right, near.right)
	};
	return { box, by };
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

function edge(el: Element, back: boolean): { box: Box; by: Element } | null {
	const range = el.ownerDocument.createRange();
	for (
		let n: Node | null = el;
		n && n.nodeType === 1;
		n = n.parentNode?.nodeType === 11 ? (n.parentNode as ShadowRoot).host : n.parentNode
	)
		for (
			let s = back ? n.previousSibling : n.nextSibling;
			s;
			s = back ? s.previousSibling : s.nextSibling
		) {
			const box = drawn(s, range);
			if (box) return { box, by: stand_in(s, back) ?? boxed_above(s) };
		}
	return null;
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

function up(n: Element): Element | null {
	return n.parentElement ?? (n.parentNode as ShadowRoot | null)?.host ?? null;
}

function path_to(el: Element): Node[] {
	const path: Node[] = [];
	for (let n = el.parentNode; n; n = n.nodeType === 11 ? (n as ShadowRoot).host : n.parentNode)
		path.push(n);
	return path;
}

// @why text has no element and a `display: contents` element no box, so a box-less region's text is placed by the nearest ancestor whose box holds all the text draws, or clips it on both axes (text can't leave a clip), across shadow roots: early, never late (test: test/browser/region-box.test.ts › a region that draws only text, below the fold, is seen once it is scrolled to, and not before (#2470 review 1))
function laid_out(el: Element, drawn: Box): Element | null {
	for (let a = up(el); a; a = up(a)) {
		if (a === el.ownerDocument.documentElement) return a;
		const css = getComputedStyle(a);
		if (css.display === 'contents') continue;
		const box = a.getBoundingClientRect();
		if (
			(drawn.top >= box.top &&
				drawn.bottom <= box.bottom &&
				drawn.left >= box.left &&
				drawn.right <= box.right) ||
			(css.overflowX !== 'visible' && css.overflowY !== 'visible')
		)
			return a;
	}
	return null;
}

function place(
	el: Element,
	read: (el: Element) => Seen | undefined,
	placed: (host: Element) => boolean | undefined,
	within: (box: Box) => boolean,
	host: (boxes: readonly Element[], holder: Element | null) => void
): boolean | undefined {
	let on = decide(el, DEPTH, read, { n: BUDGET });
	const own = read(el);
	let boxes: readonly Element[] = NONE;
	let holder: Element | null = null;
	if (on === false && own && !(own.w > 0 && own.h > 0) && el.isConnected) {
		const text = text_box(el, DEPTH, read);
		if (text) {
			holder = laid_out(el, text);
			if (holder) boxes = [holder];
			on = holder ? placed(holder) : true;
		} else if (holds_nothing(el)) {
			const at = spot(el);
			boxes = at.by;
			on = at.box !== null && within(at.box);
		}
	}
	host(boxes, holder);
	return on;
}

class Hearing {
	#observer: MutationObserver | null = null;
	readonly #by = new Map<Node, Set<Element>>();
	readonly #init: MutationObserverInit;
	readonly #owner: Life;
	readonly #on: (records: MutationRecord[]) => void;

	constructor(init: MutationObserverInit, owner: Life, on: (records: MutationRecord[]) => void) {
		this.#init = init;
		this.#owner = owner;
		this.#on = on;
	}

	of(target: Node): ReadonlySet<Element> | undefined {
		return this.#by.get(target);
	}

	hear(target: Node, watched: Element): void {
		let by = this.#by.get(target);
		if (!by) {
			this.#by.set(target, (by = new Set()));
			(this.#observer ??= this.#owner.watch(new MutationObserver(this.#on))).observe(
				target,
				this.#init
			);
		}
		by.add(watched);
	}

	// @why a MutationObserver has no unobserve: it disconnects and observes the targets left again (test: test/browser/viewport-shared.test.ts › a box-less region the tracker lets go is no longer observed for swaps (#1255))
	stop(targets: readonly Node[], watched: Element): void {
		let gone = false;
		for (const target of targets) {
			const by = this.#by.get(target);
			if (!by?.delete(watched) || by.size) continue;
			this.#by.delete(target);
			gone = true;
		}
		if (!gone) return;
		const observer = this.#observer!;
		const pending = observer.takeRecords();
		observer.disconnect();
		for (const t of this.#by.keys()) observer.observe(t, this.#init);
		if (pending.length) tasks.micro(() => this.#on(pending));
	}
}

class Tracker {
	readonly io: IntersectionObserver;
	readonly ro: ResizeObserver | null;
	readonly seen = new WeakMap<Element, Seen>();
	readonly part_of = new WeakMap<Element, Set<Element>>();
	readonly followed = new WeakMap<Element, Map<Element, readonly Element[]>>();
	readonly heard = new Map<Element, Set<Heard>>();
	readonly decided = new WeakMap<Element, boolean>();
	readonly read = (el: Element): Seen | undefined => this.seen.get(el);
	readonly owner: Life;
	readonly #hosts = new Map<Element, readonly Element[]>();
	readonly #holders = new Map<Element, Element>();
	readonly #margin: string;
	readonly #swaps: Hearing;
	readonly #moves: Hearing;
	readonly #paths = new Map<Element, readonly Node[]>();
	readonly #moved_since_frame = new Set<Element>();
	readonly #boxless = new Map<Element, readonly Element[]>();

	constructor(root_margin: string, owner: Life) {
		this.owner = owner;
		this.#margin = root_margin;
		this.#swaps = new Hearing(SWAPS, owner, (records) => this.#swapped(records));
		this.#moves = new Hearing(MOVES, owner, (records) => this.#moved(records));
		const io = seen.observer((entries) => this.#report(entries), { rootMargin: root_margin });
		if (!io) throw new ReferenceError('IntersectionObserver is not defined');
		this.io = owner.watch(io);
		this.ro =
			typeof ResizeObserver === 'undefined'
				? null
				: owner.watch(new ResizeObserver((entries) => this.#resized(entries)));
	}

	// @why IntersectionObserver sends nothing when an element off screen loses or gains its box (a class turns it display: contents, an image loads), and a ResizeObserver does (test: test/browser/region-box.test.ts › a region below the screen whose piece loses its box by a class on the piece wakes by the time it is scrolled to (#2470 review 16))
	#resized(entries: ResizeObserverEntry[]): void {
		const touched = new Set<Element>();
		for (const e of entries) {
			const t = e.target;
			const part = this.part_of.get(t);
			const s = this.seen.get(t);
			if (!part || !s) continue;
			const r = t.getBoundingClientRect();
			this.seen.set(t, { crosses: s.crosses, w: r.width, h: r.height });
			for (const watched of part) touched.add(watched);
		}
		for (const el of touched) this.#settle(el);
	}

	#swapped(records: MutationRecord[]): void {
		const touched = new Set<Element>();
		for (const r of records)
			for (let n: Node | null = r.target; n; n = n.parentNode) {
				const part = this.part_of.get(n as Element);
				if (!part) continue;
				for (const watched of part) touched.add(watched);
				break;
			}
		for (const el of touched) this.#settle(el);
	}

	watch(el: Element, given: Heard): () => void {
		let set = this.heard.get(el);
		if (!set) {
			this.heard.set(el, (set = new Set()));
			this.#observe(el, el);
		}
		const heard: Heard = (on) => given(on);
		set.add(heard);
		const known = this.decided.get(el);
		if (known !== undefined)
			tasks.micro(() => {
				if (this.heard.get(el)?.has(heard)) heard(known);
			});
		else if (this.seen.has(el)) tasks.micro(() => this.#settle(el));
		return () => {
			const now = this.heard.get(el);
			if (!now?.delete(heard) || now.size) return;
			this.heard.delete(el);
			this.#boxless.delete(el);
			this.decided.delete(el);
			this.#host(el, NONE, null);
			this.#follow(el, el, DEPTH, false);
		};
	}

	#host(el: Element, boxes: readonly Element[], holder: Element | null): void {
		const was = this.#hosts.get(el) ?? NONE;
		this.#hear_moves(el, boxes.length ? path_to(el) : NONE);
		if (holder) this.#holders.set(el, holder);
		else this.#holders.delete(el);
		for (const b of was) if (!boxes.includes(b)) this.#unobserve(b, el);
		for (const b of boxes) if (!was.includes(b)) this.#observe(b, el);
		if (boxes.length) this.#hosts.set(el, boxes);
		else this.#hosts.delete(el);
	}

	// @why moving a node between a text-only region and its holder leaves the old holder's box as it was, so neither observer of that box reports it (test: test/browser/region-box.test.ts › a region that draws only text, when the app moves a box-less wrapper around it from a box below the screen into one on it, is seen on screen (#2472))
	// @why a selector on an attribute, or on any ancestor of a text-only region (its holder's ancestors too), restyles a box-less wrapper with no box an observer watches changing, and so does a move that puts the holder under a new ancestor (test: test/browser/region-box.test.ts › a region that draws only text, when the app moves its holder under an element whose class draws a box-less wrapper around it on screen, is seen on screen (#2476))
	#hear_moves(el: Element, path: readonly Node[]): void {
		const was = this.#paths.get(el);
		if (was) this.#moves.stop(path.length ? was.filter((n) => !path.includes(n)) : was, el);
		for (const n of path) this.#moves.hear(n, el);
		if (path.length) this.#paths.set(el, path);
		else this.#paths.delete(el);
	}
	// @why a script may write a style above the page on every frame (a scroll handler setting a CSS variable), and a layout read in the observer's microtask forces a style recalc each time, so moves settle once, at the next frame (test: test/browser/region-box.test.ts › text-only regions read no layout on each of many writes in a frame that give a wrapper around them a box, only at the frame (#2476))
	#moved(records: MutationRecord[]): void {
		const pending = this.#moved_since_frame;
		const first = pending.size === 0;
		for (const r of records) for (const el of this.#moves.of(r.target) ?? NONE) pending.add(el);
		if (first && pending.size > 0) this.owner.later(() => this.#settle_moved(), 'frame');
	}
	#settle_moved(): void {
		const touched = Array.from(this.#moved_since_frame);
		this.#moved_since_frame.clear();
		for (const el of touched)
			if (!this.#still_boxless(el)) this.#settle(el);
			else this.#hear_moves(el, path_to(el));
	}

	// @why a text-only region whose wrappers up to its holder all stay `display: contents` draws its text in that holder, whose own observers report every move of it; so a style written on the page that leaves the chain as it was needs no layout read (test: test/browser/region-box.test.ts › text-only regions read no layout when a script writes a style on the page that leaves every one of them box-less in the same box, once or many times in a frame (#2476))
	#still_boxless(el: Element): boolean {
		const chain = this.#boxless.get(el);
		const host = this.#holders.get(el);
		if (!chain || !host) return false;
		for (let i = 0; i < chain.length; i++) {
			const n = chain[i];
			if (up(n) !== (chain[i + 1] ?? host) || getComputedStyle(n).display !== 'contents')
				return false;
		}
		return true;
	}

	#note_boxless(el: Element): void {
		this.#boxless.delete(el);
		const host = this.#holders.get(el);
		if (!host) return;
		const chain: Element[] = [];
		let n: Element | null = el;
		for (; n && n !== host; n = up(n)) {
			if (getComputedStyle(n).display !== 'contents') return;
			chain.push(n);
		}
		if (n === host) this.#boxless.set(el, chain);
	}

	#observe(target: Element, watched: Element): void {
		let part = this.part_of.get(target);
		if (!part) this.part_of.set(target, (part = new Set()));
		if (!part.size) {
			this.io.observe(target);
			this.ro?.observe(target);
		}
		part.add(watched);
	}

	#unobserve(target: Element, watched: Element): void {
		const part = this.part_of.get(target);
		if (!part?.delete(watched) || part.size) return;
		this.part_of.delete(target);
		this.seen.delete(target);
		this.io.unobserve(target);
		this.ro?.unobserve(target);
	}

	#follow(
		target: Element,
		watched: Element,
		depth: number,
		keep: boolean,
		left: { n: number } = { n: 0 }
	): void {
		const s = this.seen.get(target);
		const deeper = keep && depth > 0 && s !== undefined && !(s.w > 0 && s.h > 0);
		if (deeper) this.#swaps.hear(target, watched);
		else this.#swaps.stop([target], watched);
		let by = this.followed.get(target);
		const had = by?.get(watched) ?? NONE;
		const now = deeper ? pieces(target, left.n).slice(0, left.n) : NONE;
		left.n -= now.length;
		for (const c of now) this.#observe(c, watched);
		for (const c of had) if (!now.includes(c)) this.#follow(c, watched, 0, false);
		for (const c of now) this.#follow(c, watched, depth - 1, true, left);
		if (now.length) {
			if (!by) this.followed.set(target, (by = new Map()));
			by.set(watched, now);
		} else if (by?.delete(watched) && by.size === 0) this.followed.delete(target);
		if (!keep) this.#unobserve(target, watched);
	}

	#report(entries: IntersectionObserverEntry[]): void {
		const touched = new Set<Element>();
		for (const e of entries) {
			const t = e.target;
			const part = this.part_of.get(t);
			if (!part) continue;
			for (const watched of part) touched.add(watched);
			if (!t.isConnected && !this.heard.has(t)) {
				for (const watched of Array.from(part)) this.#follow(t, watched, 0, false);
				continue;
			}
			const r = e.boundingClientRect;
			this.seen.set(t, { crosses: e.isIntersecting, w: r.width, h: r.height });
		}
		for (const el of touched) this.#settle(el);
	}

	#settle(el: Element): void {
		const set = this.heard.get(el);
		if (!set) return;
		this.#follow(el, el, DEPTH, true, { n: BUDGET });
		const on = place(
			el,
			this.read,
			(box) => this.seen.get(box)?.crosses,
			(box) => meets(box, grown(this.#margin)),
			(boxes, holder) => this.#host(el, boxes, holder)
		);
		this.#note_boxless(el);
		if (on === undefined || on === this.decided.get(el)) return;
		this.decided.set(el, on);
		for (const heard of Array.from(set)) heard(on);
	}
}

class Trackers {
	readonly by_margin = new Map<string, Tracker>();
	readonly owner: Life = rootLife();
}
let T: Trackers | null = null;

/**
 * Watch whether `el` is on screen (the root grown by `root_margin`): `heard` gets its state once it
 * is known, then every change, until the returned stop is called. A watcher that joins late gets the
 * state known at once.
 */
export function watch_viewport(el: Element, root_margin: string, heard: Heard): () => void {
	const all = (T ??= new Trackers());
	let t = all.by_margin.get(root_margin);
	if (!t) all.by_margin.set(root_margin, (t = new Tracker(root_margin, all.owner)));
	return t.watch(el, heard);
}

/** Watch until the FIRST time `el` is on screen, then fire once and stop. `unseen` hears each time
 *  it is known to be off screen before that. */
export function once_on_screen(
	el: Element,
	root_margin: string,
	fire: () => void,
	unseen?: () => void
): () => void {
	const stop = watch_viewport(el, root_margin, (on) => {
		if (!on) return unseen?.();
		stop();
		fire();
	});
	return stop;
}

/** Is `el` on screen now? What the tracker last decided when something watches it, else measured
 *  by the same rule. */
export function on_screen(el: Element): boolean {
	if (typeof innerHeight === 'undefined' || !el.isConnected) return false;
	const known = T?.by_margin.get('0px')?.decided.get(el);
	if (known !== undefined) return known;
	return (
		place(
			el,
			measure,
			(box) => measure(box).crosses,
			(box) => meets(box, grown('0px')),
			() => {}
		) === true
	);
}

// @why IntersectionObserver counts a box that only touches the screen's edge as crossing, and an element with no box (display: contents or none) never (test: test/browser/region-box.test.ts › the box agrees with the viewport watch: on screen, it crosses the screen; with no box, it is not on screen, unless it is an element with no size yet, which may grow (#2470 review 9), or a region with nothing in it, which lies where it sits (#2722))
function measure(el: Element): Seen {
	const r = el.getBoundingClientRect();
	return {
		crosses:
			el.getClientRects().length > 0 &&
			r.bottom >= 0 &&
			r.right >= 0 &&
			r.top <= innerHeight &&
			r.left <= innerWidth,
		w: r.width,
		h: r.height
	};
}

/** Test seam: how many observers exist (one per distinct root margin). */
export function tracker_count(): number {
	return T?.by_margin.size ?? 0;
}

/** Test seam: a fresh document (every observer disconnected, every watch forgotten). */
export function reset_viewport(): void {
	if (T !== null) T.owner.close();
	T = null;
}
