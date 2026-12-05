/** Where an element lies on the page, in viewport pixels. */
export type Box = {
	top: number;
	bottom: number;
	left: number;
	right: number;
	/** Some of it lies past the walk's reach and may draw anywhere: count it as on screen. */
	past?: boolean;
};

/** How far a walk of a region's pieces reads. What lies past it counts as on screen. */
export type Reach = {
	/** Levels of box-less elements a walk steps through. */
	depth: number;
	/** Elements one walk of a region reads in all, at every level. */
	budget: number;
	/** The element children of `el` a walk reads, in order, up to one past `max` (one past says the
	 *  walk ran out of budget). Elements that never draw are not counted. */
	pieces: (el: Element, max: number) => Element[];
	/** Is `el`, which has no box, hidden (`display: none`)? Then it and all in it draw nothing. */
	hidden: (el: Element) => boolean;
	/** Does `el`, which has no box, draw what a walk of plain light DOM can't read: a shadow host, a
	 *  custom element (it may have a shadow root no one can see, or get one later), a slot,
	 *  generated content (`::before` or `::after`) that draws, or, unless it is `off` (hidden), no
	 *  box and nothing in it at all (what draws there is a closed shadow root's)? Then it counts as
	 *  on screen. */
	opaque: (el: Element, off: boolean) => boolean;
	/** The box around two boxes; past when either is. */
	union: (a: Box | null, b: Box) => Box;
};

const DEPTH = 3;
const BUDGET = 128;
const SILENT = /^(script|style|template|link|meta)$/i;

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

function pieces(el: Element, max: number): Element[] {
	const out: Element[] = [];
	for (let c = el.firstElementChild; c && out.length <= max; c = c.nextElementSibling)
		if (!SILENT.test(c.tagName)) out.push(c);
	return out;
}

function hidden(el: Element): boolean {
	return getComputedStyle(el).display === 'none';
}

function opaque(el: Element, off: boolean): boolean {
	const name = el.localName;
	if (el.shadowRoot || name === 'slot' || (name.includes('-') && !name.startsWith('ogygia-')))
		return true;
	if (
		!off &&
		!name.startsWith('ogygia-') &&
		!el.firstElementChild &&
		!/\S/.test(el.textContent!) &&
		!el.getClientRects().length
	)
		return true;
	for (const at of ['::before', '::after'])
		if (!/^(none|normal|""|'')$/.test(getComputedStyle(el, at).content)) return true;
	return false;
}

/** The one reach every reader of a region's pieces uses: the viewport watch, the scroll hold, and
 *  devtools. */
export const REACH: Reach = {
	depth: DEPTH,
	budget: BUDGET,
	pieces,
	hidden,
	opaque,
	union
};
