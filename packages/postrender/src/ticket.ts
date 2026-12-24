import { clock, random } from '@ogygia/machine';
import type { PostrenderPutOptions, PostrenderStore } from './types.ts';

/** One render's put: its id, its TTL, and the wall-clock ms its page expires at. A store's put
 *  claims it when the options it was given carry it unchanged; the registry fences only a claimed
 *  ticket's put. */
export class Ticket {
	readonly id: string;
	readonly ttl: number;
	readonly until: number;
	#claimed = false;

	constructor(ttl: number) {
		this.id = random.uuid();
		this.ttl = ttl;
		this.until = clock.wall() + ttl * 1000;
	}

	/** Whether a store's put wrote under this ticket. */
	get claimed(): boolean {
		return this.#claimed;
	}

	/** A put with `ttl` writes under this ticket when its TTL is the ticket's: true, and claimed. */
	claim(ttl: number): boolean {
		if (ttl !== this.ttl) return false;
		this.#claimed = true;
		return true;
	}
}

/** Where a render's put options carry its ticket: a store that fences puts reads it there. */
export const TICKET: unique symbol = Symbol.for('ogygia.postrender.ticket');

/** A store's take-back of one put: the page goes, and the put can no longer land. */
export const RETRACT: unique symbol = Symbol.for('ogygia.postrender.retract');

/** Put options with the render's ticket on them. */
export type Ticketed = PostrenderPutOptions & { readonly [TICKET]?: Ticket };

/** A store whose take-back fences the put it takes back. */
export interface Retracts {
	[RETRACT](key: string, ticket: Ticket): Promise<void>;
}

/** A fresh put's ticket: a new id, expiring `ttl` seconds from now. */
export function new_ticket(ttl: number): Ticket {
	return new Ticket(ttl);
}

/** The ticket `options` carry, claimed, when it matches their TTL; else a fresh one, which no
 *  take-back names: the put is not fenced, and keeps the TTL it was given. */
export function ticket_of(options: PostrenderPutOptions): Ticket {
	const carried = (options as Ticketed)[TICKET];
	return carried?.claim(options.ttl) ? carried : new_ticket(options.ttl);
}

/** Whether `store` fences the puts it takes back. */
export function retracts(store: PostrenderStore): store is PostrenderStore & Retracts {
	return typeof (store as Partial<Retracts>)[RETRACT] === 'function';
}
