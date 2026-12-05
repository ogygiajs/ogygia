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
	/** What `el` draws through, in the flattened tree: an open shadow root's children in place of
	 *  its own, a slot's assigned nodes (or its fallback), else its children. */
	kids: (el: Element) => Iterable<Node>;
	/** The element kids of `el` a walk reads, in order, up to one past `max` (one past says the walk
	 *  ran out of budget). Elements that never draw are not counted. */
	pieces: (el: Element, max: number) => Element[];
	/** Is `el`, which has no box, hidden (`display: none`)? Then it and all in it draw nothing. */
	hidden: (el: Element) => boolean;
	/** Does `el`, which has no box, draw what a walk can't read: generated content (`::before` or
	 *  `::after`), or a closed shadow root (a defined custom element with no light content)? Then it
	 *  counts as on screen. */
	opaque: (el: Element) => boolean;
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

function kids(el: Element): Iterable<Node> {
	if (el.shadowRoot) return el.shadowRoot.childNodes;
	if (el instanceof HTMLSlotElement) {
		const given = el.assignedNodes();
		if (given.length) return given;
	}
	return el.childNodes;
}

function pieces(el: Element, max: number): Element[] {
	const out: Element[] = [];
	for (const c of kids(el)) {
		if (out.length > max) break;
		if (c.nodeType === 1 && !SILENT.test((c as Element).tagName)) out.push(c as Element);
	}
	return out;
}

function hidden(el: Element): boolean {
	return getComputedStyle(el).display === 'none';
}

function opaque(el: Element): boolean {
	const name = el.localName;
	if (
		name.includes('-') &&
		!name.startsWith('ogygia-') &&
		!el.shadowRoot &&
		!el.firstChild &&
		customElements.get(name)
	)
		return true;
	for (const at of ['::before', '::after'])
		if (!/^(none|normal)$/.test(getComputedStyle(el, at).content)) return true;
	return false;
}

/** The one reach every reader of a region's pieces uses: the viewport watch, the scroll hold, and
 *  devtools. */
export const REACH: Reach = {
	depth: DEPTH,
	budget: BUDGET,
	kids,
	pieces,
	hidden,
	opaque,
	union
};
