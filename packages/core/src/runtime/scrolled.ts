/** The elements a scroll moved on this page, so the put-back of a failed hydrate reads the scroll of
 *  only these, not of every element of every region. A scroll lands in the next scroll event: one
 *  made in the same task as a failed hydrate is not seen, and not put back. */
export class Scrolled {
	/** The scrolled elements, each once; one that left the page goes when a new element scrolls. */
	readonly list: Set<Element> = new Set();
	#watching = false;

	/** Starts noting scrolls on `doc`, once; the listener lives as long as the document. */
	watch(doc: Document): void {
		if (this.#watching) return;
		this.#watching = true;
		// oxlint-disable-next-line ogygia/owned-effects -- the scroll note, installed once (`#watching`) for every region: it lives as long as the document
		doc.addEventListener('scroll', this.#note, { capture: true, passive: true });
	}

	readonly #note = (e: Event): void => {
		const t = e.target;
		if (!(t instanceof Element) || this.list.has(t)) return;
		for (const el of this.list) if (!el.isConnected) this.list.delete(el);
		this.list.add(t);
	};
}

/** The page's one note of scrolled elements. */
export const scrolled: Scrolled = new Scrolled();
