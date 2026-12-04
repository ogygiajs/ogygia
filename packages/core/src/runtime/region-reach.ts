/** How far a walk of a region's pieces reads, and where it places what it can't read. */
export type Reach = {
	/** Levels of box-less elements a walk steps through. */
	depth: number;
	/** Elements a walk reads under one box-less element. */
	width: number;
	/** The element children of `el` a walk reads, in order, up to one past `width` (one past says
	 *  the walk ran out of width). Elements that never draw are not counted. */
	pieces: (el: Element) => Element[];
	/** The nearest ancestor of `el` with a box that holds what `el` draws, across shadow roots;
	 *  null when there is none. */
	laid_out: (el: Element) => Element | null;
};

const DEPTH = 3;
const WIDTH = 16;
const SILENT = /^(script|style|template|link|meta)$/i;

function pieces(el: Element): Element[] {
	const out: Element[] = [];
	for (let c = el.firstElementChild; c && out.length <= WIDTH; c = c.nextElementSibling)
		if (!SILENT.test(c.tagName)) out.push(c);
	return out;
}

function up(n: Element): Element | null {
	return n.parentElement ?? (n.parentNode as ShadowRoot | null)?.host ?? null;
}

// @why text has no element and a `display: contents` element no box, so what a box-less region's walk can't place is placed by the nearest ancestor whose box holds all it draws (or clips it), across shadow roots: early, never late (test: test/browser/region-box.test.ts › a region that draws only text, below the fold, is seen once it is scrolled to, and not before (#2470 review 1))
function laid_out(el: Element): Element | null {
	const range = el.ownerDocument.createRange();
	range.selectNodeContents(el);
	const drawn = range.getBoundingClientRect();
	const none = drawn.width === 0 && drawn.height === 0;
	for (let a = up(el); a; a = up(a)) {
		if (a === document.documentElement) return a;
		const css = getComputedStyle(a);
		if (css.display === 'contents') continue;
		const box = a.getBoundingClientRect();
		const holds =
			none ||
			(drawn.top >= box.top &&
				drawn.bottom <= box.bottom &&
				drawn.left >= box.left &&
				drawn.right <= box.right);
		if (holds || (css.overflowX !== 'visible' && css.overflowY !== 'visible')) return a;
	}
	return null;
}

/** The one reach every reader of a region's pieces uses: the viewport watch, the scroll hold, and
 *  devtools. */
export const REACH: Reach = { depth: DEPTH, width: WIDTH, pieces, laid_out };
