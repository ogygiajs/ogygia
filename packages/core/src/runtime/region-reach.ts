/** How far a walk of a region's pieces reads. What lies past it counts as on screen. */
export type Reach = {
	/** Levels of box-less elements a walk steps through. */
	depth: number;
	/** Elements one walk of a region reads in all, at every level. */
	budget: number;
	/** The element children of `el` a walk reads, in order, up to one past `max` (one past says
	 *  the walk ran out of budget). Elements that never draw are not counted. */
	pieces: (el: Element, max: number) => Element[];
	/** Is `el`, which has no box, hidden (`display: none`)? Then it and all in it draw nothing, and
	 *  the walk does not step into it. */
	hidden: (el: Element) => boolean;
};

const DEPTH = 3;
const BUDGET = 128;
const SILENT = /^(script|style|template|link|meta)$/i;

function pieces(el: Element, max: number): Element[] {
	const out: Element[] = [];
	for (let c = el.firstElementChild; c && out.length <= max; c = c.nextElementSibling)
		if (!SILENT.test(c.tagName)) out.push(c);
	return out;
}

function hidden(el: Element): boolean {
	return getComputedStyle(el).display === 'none';
}

/** The one reach every reader of a region's pieces uses: the viewport watch, the scroll hold, and
 *  devtools. */
export const REACH: Reach = { depth: DEPTH, budget: BUDGET, pieces, hidden };
