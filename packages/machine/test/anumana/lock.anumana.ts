/**
 * Lock (internal/formal/designs/Lock.tla, promises/LockPromise.tla) on the real `lock()`: three
 * owners take, seize, ask with a signal and abort, in every order. An owner that holds a token owes
 * its free, a timer: it comes at a later step, also after the token went stale.
 */
import { always, can, eventually, model, notChecked, pick, reaches, state } from 'anumana';
import { lock, type Lock, type LockToken } from '../../src/lock.ts';
import { scope, type Scope } from '../../src/scope.ts';

const OWNERS = ['o1', 'o2', 'o3'] as const;
type Owner = (typeof OWNERS)[number];
/** Tokens a take or a seize may mint; a hand-off to a waiter mints one besides. */
const MAX_TOKENS = 4;
const MAX_ASKS = 3;

interface Ask {
	ticket: number;
	state: 'waiting' | 'got' | 'rejected';
	aborted: boolean;
	/** The abort listeners the code holds on the ask's signal. */
	listening: number;
}

/** An ask's signal, counting the abort listeners the code adds and removes. */
class Watched {
	readonly ac = new AbortController();
	readonly ask: Ask;
	readonly reason: { ticket: number };
	#once = 0;

	constructor(ask: Ask) {
		this.ask = ask;
		this.reason = { ticket: ask.ticket };
		const signal = this.ac.signal;
		signal.addEventListener = this.#add.bind(this, signal.addEventListener.bind(signal));
		signal.removeEventListener = this.#remove.bind(this, signal.removeEventListener.bind(signal));
	}

	abort(): void {
		this.ask.aborted = true;
		this.ac.abort(this.reason);
		this.ask.listening = Math.max(0, this.ask.listening - this.#once);
	}

	#add(add: AbortSignal['addEventListener'], type: string, fn: never, options?: never): void {
		if (type === 'abort') this.ask.listening++;
		if (type === 'abort' && (options as AddEventListenerOptions | undefined)?.once) this.#once++;
		add(type, fn, options);
	}

	#remove(remove: AbortSignal['removeEventListener'], type: string, fn: never): void {
		if (type === 'abort') this.ask.listening = Math.max(0, this.ask.listening - 1);
		remove(type, fn);
	}
}

/** The real lock, three owners, and what each call gave. */
class LockWorld {
	#lock: Lock = lock();
	/** Owns the timers that free each token handed out. */
	#owner: Scope = scope();
	#asks = new Map<Owner, Watched>();
	seen = state({
		held: false,
		/** The last token handed out, until it is freed: the one that holds the lock. */
		cur: 0,
		tokens: { o1: 0, o2: 0, o3: 0 } as Record<Owner, number>,
		asks: {} as Partial<Record<Owner, Ask>>,
		issued: 0,
		tickets: 0,
		granted: [] as number[],
		took: { held: false, got: false },
		stale_free_worked: false,
		holder_free_refused: false,
		aborted_got: false,
		wrong_reason: false,
		/** In this step, a waiter that asked while the lock was held got it from a free. */
		handed_off: false,
		/** In this step, a free came with a token that was no longer the holder's. */
		stale_freed: false
	});

	take(): void {
		this.#new_step();
		const o = pick(...OWNERS);
		if (!this.#idle(o) || this.seen.issued >= MAX_TOKENS) return;
		const held = this.#lock.held;
		const token = this.#lock.take();
		this.seen.took = { held, got: token !== null };
		if (token === null) return;
		this.seen.issued++;
		this.#hand(o, token);
	}

	seize(): void {
		this.#new_step();
		const o = pick(...OWNERS);
		if (!this.#idle(o) || this.seen.issued >= MAX_TOKENS) return;
		this.seen.issued++;
		this.#hand(o, this.#lock.seize());
	}

	ask(): void {
		this.#new_step();
		const o = pick(...OWNERS);
		if (!this.#idle(o) || this.seen.tickets >= MAX_ASKS) return;
		const ask: Ask = {
			ticket: ++this.seen.tickets,
			state: 'waiting',
			aborted: false,
			listening: 0
		};
		const watched = new Watched(ask);
		this.seen.asks[o] = ask;
		this.#asks.set(o, watched);
		const held = this.#lock.held;
		this.#lock
			.acquire(watched.ac.signal)
			.then(this.#granted.bind(this, o, ask, held), this.#refused.bind(this, watched));
		this.seen.held = this.#lock.held;
	}

	abort(): void {
		this.#new_step();
		const o = pick(...OWNERS);
		const ask = this.seen.asks[o];
		if (ask?.state === 'waiting' && !ask.aborted) this.#asks.get(o)?.abort();
	}

	one_holder(): boolean {
		const held = Object.values(this.seen.tokens).filter(LockWorld.#nonzero);
		return new Set(held).size === held.length;
	}

	take_while_held_gives_null(): boolean {
		return !(this.seen.took.held && this.seen.took.got);
	}

	held_while_last_token_out(): boolean {
		return this.seen.held === (this.seen.cur !== 0);
	}

	aborted_never_gets(): boolean {
		return !this.seen.aborted_got;
	}

	rejects_with_own_reason(): boolean {
		return !this.seen.wrong_reason;
	}

	stale_free_refused(): boolean {
		return !this.seen.stale_free_worked;
	}

	no_wait_while_free(): boolean {
		return this.#waiting() === 0 || this.seen.held;
	}

	in_order_asked(): boolean {
		return this.seen.granted.every(LockWorld.#after_the_one_before);
	}

	listens_while_waiting(): boolean {
		return Object.values(this.seen.asks).every(LockWorld.#listens_right);
	}

	holder_free_works(): boolean {
		return !this.seen.holder_free_refused;
	}

	nobody_waits(): boolean {
		return this.#waiting() === 0;
	}

	handed_by_a_free(): boolean {
		return this.seen.handed_off;
	}

	stale_token_freed(): boolean {
		return this.seen.stale_freed;
	}

	#idle(o: Owner): boolean {
		return this.seen.tokens[o] === 0 && this.seen.asks[o]?.state !== 'waiting';
	}

	#waiting(): number {
		return Object.values(this.seen.asks).filter(LockWorld.#is_waiting).length;
	}

	/** The witnesses of `reaches` say what happened in this step only: kept, they would split every later state in two. */
	#new_step(): void {
		this.seen.handed_off = false;
		this.seen.stale_freed = false;
	}

	#hand(o: Owner, token: LockToken): void {
		this.seen.tokens[o] = token;
		this.seen.cur = token;
		this.seen.held = this.#lock.held;
		this.#owner.timeout(this.#free.bind(this, o), 1);
	}

	#free(o: Owner): void {
		this.#new_step();
		const token = this.seen.tokens[o];
		const holds = token === this.seen.cur;
		const before = this.#lock.held;
		this.seen.tokens[o] = 0;
		if (!holds) this.seen.stale_freed = true;
		const freed = this.#lock.free(token as LockToken);
		if (holds && freed) this.seen.cur = 0;
		else if (holds) this.seen.holder_free_refused = true;
		else if (freed || this.#lock.held !== before) this.seen.stale_free_worked = true;
		this.seen.held = this.#lock.held;
	}

	/** `queued`: the lock was held when it asked, so only a free can hand it over. */
	#granted(o: Owner, ask: Ask, queued: boolean, token: LockToken): void {
		ask.state = 'got';
		if (ask.aborted) this.seen.aborted_got = true;
		this.seen.granted.push(ask.ticket);
		if (queued) this.seen.handed_off = true;
		this.#hand(o, token);
	}

	#refused(watched: Watched, error: unknown): void {
		watched.ask.state = 'rejected';
		if (error !== watched.reason) this.seen.wrong_reason = true;
	}

	static #nonzero(this: void, token: number): boolean {
		return token !== 0;
	}

	static #is_waiting(this: void, ask: Ask): boolean {
		return ask.state === 'waiting';
	}

	static #listens_right(this: void, ask: Ask): boolean {
		return ask.listening === (ask.state === 'waiting' ? 1 : 0);
	}

	static #after_the_one_before(
		this: void,
		ticket: number,
		i: number,
		all: readonly number[]
	): boolean {
		return i === 0 || all[i - 1]! < ticket;
	}
}

function setup(): void {
	const w = new LockWorld();
	can('an owner takes it', w.take.bind(w));
	can('an owner seizes it', w.seize.bind(w));
	can('an owner asks for it with a signal', w.ask.bind(w));
	can("an owner's ask is aborted", w.abort.bind(w));
	always('one holder: no two owners hold the same token', w.one_holder.bind(w));
	always('take() while held gives null', w.take_while_held_gives_null.bind(w));
	always(
		'it is held exactly while the last token handed out is not freed',
		w.held_while_last_token_out.bind(w)
	);
	always('an aborted ask never gets the lock', w.aborted_never_gets.bind(w));
	always('an aborted ask rejects with its own signal’s reason', w.rejects_with_own_reason.bind(w));
	always('a free with a token that went stale is refused', w.stale_free_refused.bind(w));
	always('nobody waits for a free lock', w.no_wait_while_free.bind(w));
	always('waiters get it in the order they asked', w.in_order_asked.bind(w));
	always(
		'a waiting ask listens for its abort once, a settled one not at all',
		w.listens_while_waiting.bind(w)
	);
	always('the holder’s free is never refused', w.holder_free_works.bind(w));
	eventually('every waiter is served', w.nobody_waits.bind(w));
	reaches('a waiter is handed the lock by a free', w.handed_by_a_free.bind(w));
	reaches('a token that went stale is freed', w.stale_token_freed.bind(w));
	notChecked(
		'acquire() without a signal, and an acquire whose signal aborted before the call: every ask here carries a fresh signal',
		`more than ${MAX_TOKENS} takes and seizes, or ${MAX_ASKS} asks, in one run`
	);
}

model('lock', { steps: 6 }, setup);
