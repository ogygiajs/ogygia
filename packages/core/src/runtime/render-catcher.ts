/**
 * @packageDocumentation
 * A REGION'S OWN FAILURE, AS IT WAKES AND ONCE IT WOKE (#2296). Its root's boundary
 * (./RegionRoot.svelte) takes a throw from the region's component and hands it here, by where the
 * region is:
 *
 * - hydrating: the boundary takes nothing (`failed` is `null`), so a throw fails the hydrate itself;
 * - mounting (`hydrate()` returned, its first `$effect`s and onMount run): the throw is kept, and
 *   the wake asks for it ({@link RenderCatcher.mount_failure}) and fails as a hydrate does;
 * - awake: a later render that throws (a page value whose class did not load, read after a
 *   navigation, a live tick, a kept region's next props) takes the region down alone, says
 *   `region_rerender_failed` once, and is handed to the region's owner.
 *
 * Without it, Svelte drops the whole update, and every region after it stops updating.
 */
import { OgygiaError } from '../messages/lazy.ts';

type Phase = 'hydrating' | 'mounting' | 'awake' | 'down';

export class RenderCatcher {
	#phase: Phase = 'hydrating';
	#mount_error: { error: unknown } | null = null;
	readonly #entry: string;
	readonly #then: ((error: unknown) => void) | null;

	constructor(entry: string, then: ((error: unknown) => void) | null) {
		this.#entry = entry;
		this.#then = then;
	}

	/** `hydrate()` returned: a throw from here on (its first effects) fails the wake. */
	mounted(): void {
		if (this.#phase === 'hydrating') this.#phase = 'mounting';
	}

	/** What a first effect threw while the region mounted (the region is down from here), or `null`. */
	mount_failure(): { error: unknown } | null {
		const failed = this.#mount_error;
		if (failed) this.#phase = 'down';
		return failed;
	}

	/** The region woke: a render that throws from here on fails it alone (one that threw since the
	 *  wake asked, too). */
	woke(): void {
		if (this.#phase !== 'mounting') return;
		this.#phase = 'awake';
		if (this.#mount_error) this.#fail(this.#mount_error.error);
	}

	/** The boundary's `onerror`: `null` while the region hydrates, so a throw fails the hydrate. */
	get failed(): ((error: unknown) => void) | null {
		return this.#phase === 'hydrating' ? null : this.#caught;
	}

	#caught = (error: unknown): void => {
		if (this.#phase === 'mounting') this.#mount_error ??= { error };
		else if (this.#phase === 'awake') this.#fail(error);
	};

	#fail(error: unknown): void {
		this.#phase = 'down';
		console.error(new OgygiaError('region_rerender_failed', { entry: this.#entry }), error);
		this.#then?.(error);
	}
}
