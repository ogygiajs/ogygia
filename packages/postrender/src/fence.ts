/**
 * postrender — the fence a take-back leaves: a store that has one takes a render's put back out so
 * that the put can never land after it, whatever order the two reach the server in (#3089). Not a
 * package export: the Valkey and Upstash stores register theirs, and a store without one is taken
 * back with a plain `evict`.
 */
import { clock, random, slot } from '@ogygia/machine';
import type { PostrenderEntry, PostrenderPutOptions, PostrenderStore } from './types.ts';

/** One put, as a take-back names it: its id, and the wall-clock ms its page expires at. */
export interface Ticket {
	readonly id: string;
	readonly until: number;
}

/** A store's fenced put, and the take-back that fences it. */
export interface Fence {
	/** Store `entry` under `key` until `ticket.until`, unless `ticket`'s put was taken back. */
	put(
		key: string,
		entry: PostrenderEntry,
		options: PostrenderPutOptions,
		ticket: Ticket
	): Promise<void>;
	/** Take `key`'s page out, and keep `ticket`'s put from landing after. */
	retract(key: string, ticket: Ticket): Promise<void>;
}

/** One map for every copy of the package the process loads: the store an app makes from one copy
 *  may be taken back by a registry from the other. */
const fences = slot({
	name: 'ogygia.postrender.fences',
	version: 1,
	make: () => ({ of: new WeakMap<PostrenderStore, Fence>() })
});

/** `store` fences its puts with `fence`. */
export function register_fence(store: PostrenderStore, fence: Fence): void {
	fences.of.set(store, fence);
}

/** The fence `store` registered, or undefined when it has none. */
export function fence_of(store: PostrenderStore): Fence | undefined {
	return fences.of.get(store);
}

/** A fresh put's ticket: a new id, expiring `ttl` seconds from now. */
export function new_ticket(ttl: number): Ticket {
	return { id: random.uuid(), until: clock.wall() + ttl * 1000 };
}
