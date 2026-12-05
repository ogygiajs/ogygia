/** The elements a scroll moved on this page, so the put-back of a failed hydrate reads the scroll of
 *  only these, not of every element of every region. A scroll lands in the next scroll event: one
 *  made in the same task as a failed hydrate is not seen, and not put back. */
export class Scrolled {
	readonly #seen = new WeakSet<Element>();
	#list: Element[] = [];
	#watching = false;

	/** Starts noting scrolls on `doc`, once; the listener lives as long as the document. */
	watch(doc: Document): void {
		if (this.#watching) return;
		this.#watching = true;
		// oxlint-disable-next-line ogygia/owned-effects -- the scroll note, installed once (`#watching`) for every region: it lives as long as the document
		doc.addEventListener('scroll', this.#note, { capture: true, passive: true });
	}

	/** The elements under `root` a scroll moved; ones that left the page are forgotten. */
	in(root: Element): Element[] {
		const kept: Element[] = [];
		const found: Element[] = [];
		for (const el of this.#list) {
			if (!el.isConnected) {
				this.#seen.delete(el);
				continue;
			}
			kept.push(el);
			if (root.contains(el)) found.push(el);
		}
		this.#list = kept;
		return found;
	}

	readonly #note = (e: Event): void => {
		const t = e.target;
		if (!(t instanceof Element) || this.#seen.has(t)) return;
		this.#seen.add(t);
		this.#list.push(t);
	};
}

/** The page's one note of scrolled elements. */
export const scrolled: Scrolled = new Scrolled();
