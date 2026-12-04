/** How far a walk of a region's pieces reads. What lies past it counts as on screen. */
export type Reach = {
	/** Levels of box-less elements a walk steps through. */
	depth: number;
	/** Elements a walk reads under one box-less element. */
	width: number;
	/** The element children of `el` a walk reads, in order, up to one past `width` (one past says
	 *  the walk ran out of width). Elements that never draw are not counted. */
	pieces: (el: Element) => Element[];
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

/** The one reach every reader of a region's pieces uses: the viewport watch, the scroll hold, and
 *  devtools. */
export const REACH: Reach = { depth: DEPTH, width: WIDTH, pieces };
