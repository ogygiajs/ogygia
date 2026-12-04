import type { Life } from '@ogygia/machine';
import { drawn_box, type Box } from './region-box.ts';

function grown(margin: string): [top: number, right: number, bottom: number, left: number] {
	const at = margin
		.trim()
		.split(/\s+/)
		.map(
			(v, i) =>
				(parseFloat(v) || 0) * (v.endsWith('%') ? (i % 2 ? innerWidth : innerHeight) / 100 : 1)
		);
	const top = at[0] ?? 0;
	const right = at[1] ?? top;
	const bottom = at[2] ?? top;
	return [top, right, bottom, at[3] ?? right];
}

function crosses(box: Box | null, margin: string): boolean {
	if (!box) return false;
	const [top, right, bottom, left] = grown(margin);
	return (
		box.bottom > -top &&
		box.top < innerHeight + bottom &&
		box.right > -left &&
		box.left < innerWidth + right
	);
}

/**
 * The regions an IntersectionObserver cannot see (they draw only text, under no box of their own):
 * each is measured on every scroll, resize and change of the page's size, a frame later, and settled
 * again.
 */
export class DrawnWatch {
	readonly #drawn = new Set<Element>();
	readonly #owner: Life;
	readonly #margin: string;
	readonly #settle: (el: Element) => void;
	#life: Life | null = null;
	#queued = false;

	constructor(owner: Life, margin: string, settle: (el: Element) => void) {
		this.#owner = owner;
		this.#margin = margin;
		this.#settle = settle;
	}

	/** Measure `el` from now on, and whether it is on screen now. */
	on(el: Element): boolean {
		this.#drawn.add(el);
		if (!this.#life) {
			const life = (this.#life = this.#owner.child());
			const again = () => {
				if (this.#queued) return;
				this.#queued = true;
				life.later(() => {
					this.#queued = false;
					for (const drawn of Array.from(this.#drawn)) this.#settle(drawn);
				}, 'frame');
			};
			life.listen(globalThis, 'scroll', again, { capture: true, passive: true });
			life.listen(globalThis, 'resize', again, { passive: true });
			if (typeof ResizeObserver !== 'undefined')
				life.watch(new ResizeObserver(again)).observe(document.documentElement);
		}
		return crosses(drawn_box(el), this.#margin);
	}

	/** Stop measuring `el`; the listeners go with the last one. */
	delete(el: Element): void {
		if (!this.#drawn.delete(el) || this.#drawn.size) return;
		this.#life?.close();
		this.#life = null;
		this.#queued = false;
	}
}
