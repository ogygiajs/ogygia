import { clock, random } from '@ogygia/machine';
import type { PostrenderPutOptions, PostrenderStore } from './types.ts';

/** One put: its id, and the wall-clock ms its page expires at. */
export interface Ticket {
	readonly id: string;
	readonly until: number;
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
	return { id: random.uuid(), until: clock.wall() + ttl * 1000 };
}

/** The ticket `options` carry, or a fresh one for a put no render made. */
export function ticket_of(options: PostrenderPutOptions): Ticket {
	return (options as Ticketed)[TICKET] ?? new_ticket(options.ttl);
}

/** Whether `store` fences the puts it takes back. */
export function retracts(store: PostrenderStore): store is PostrenderStore & Retracts {
	return typeof (store as Partial<Retracts>)[RETRACT] === 'function';
}
