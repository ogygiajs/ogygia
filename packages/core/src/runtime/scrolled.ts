/** The elements a scroll moved on this page, so the put-back of a failed hydrate reads the scroll of
 *  only these, not of every element of every region. */
export class Scrolled {
	readonly #moved = new WeakSet<Element>();
	#watching = false;

	/** Starts noting scrolls on `doc`, once; the listener lives as long as the document. */
	watch(doc: Document): void {
		if (this.#watching) return;
		this.#watching = true;
		// oxlint-disable-next-line ogygia/owned-effects -- the scroll note, installed once (`#watching`) for every region: it lives as long as the document
		doc.addEventListener('scroll', this.#note, { capture: true, passive: true });
	}

	/** Whether a scroll moved `el` since the watch began. */
	moved(el: Element): boolean {
		return this.#moved.has(el);
	}

	readonly #note = (e: Event): void => {
		if (e.target instanceof Element) this.#moved.add(e.target);
	};
}

/** The page's one note of scrolled elements. */
export const scrolled: Scrolled = new Scrolled();
