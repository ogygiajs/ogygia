/**
 * The CDN between the network and the servers: the shared fake (`@ogygia/tooling/cdn`) on the
 * simulator's virtual clock.
 *
 * It records who each stored answer was made for (the request's cookie), so the security oracle can
 * find the one thing a shared cache must never do: hand one visitor's personal bytes to another.
 */
import { FakeCdn, type Origin, type ProfileName } from '@ogygia/tooling/cdn';
import type { Loop } from './loop.ts';

/** A stored answer served to a request with another cookie than the one it was made for. */
export interface Crossed {
	readonly url: string;
	readonly made_for: string;
	readonly served_to: string;
}

export class Cdn {
	readonly #cache: FakeCdn;
	/** Every hit served across cookies (the security oracle reads it). */
	readonly crossed: Crossed[] = [];

	constructor(loop: Loop, profile: ProfileName = 'rfc') {
		this.#cache = new FakeCdn(profile, { now: () => loop.now });
	}

	get hits(): number {
		return this.#cache.hits;
	}

	/** Answers from the store, or from `origin` (storing what may be stored). */
	async fetch(request: Request, origin: Origin): Promise<Response> {
		const served = await this.#cache.serve(request, origin);
		if (served.made_for !== null) {
			const made_for = served.made_for.get('cookie') ?? '';
			const served_to = request.headers.get('cookie') ?? '';
			if (made_for !== served_to) this.crossed.push({ url: request.url, made_for, served_to });
		}
		return served.response;
	}

	/** Empties the cache (a purge, as a deploy may do). */
	purge(): void {
		this.#cache.purge();
	}
}
