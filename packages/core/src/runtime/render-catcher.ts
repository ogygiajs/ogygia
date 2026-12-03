/**
 * @packageDocumentation
 * THE REGION'S OWN FAILURE, ONCE IT WOKE (#2296). A woken region renders again whenever what it
 * reads changes: its page's data on a navigation, a live tick, a kept region's next props. A render
 * that throws then (a page value whose class did not load, read where it is read) is that region's
 * failure: its root's boundary (./RegionRoot.svelte) takes it, says `region_rerender_failed` once, and
 * hands it to the region's owner, which takes the region down. Without it, Svelte would drop the
 * whole update, and every region after it would stop updating.
 */
import { OgygiaError } from '../messages/lazy.ts';

export class RenderCatcher {
	#armed = false;
	#said = false;
	readonly #entry: string;
	readonly #then: ((error: unknown) => void) | null;

	constructor(entry: string, then: ((error: unknown) => void) | null) {
		this.#entry = entry;
		this.#then = then;
	}

	/** The region woke: a render that throws from here on is its own failure. */
	arm(): void {
		this.#armed = true;
	}

	/** The boundary's `onerror`: `null` while the region hydrates, so a throw fails the hydrate. */
	get failed(): ((error: unknown) => void) | null {
		return this.#armed ? this.#fail : null;
	}

	#fail = (error: unknown): void => {
		if (this.#said) return;
		this.#said = true;
		console.error(new OgygiaError('region_rerender_failed', { entry: this.#entry }), error);
		this.#then?.(error);
	};
}
