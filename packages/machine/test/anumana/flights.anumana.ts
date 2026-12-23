/**
 * Flights (internal/formal/designs/Flights.tla, promises/FlightsPromise.tla) on one key of the
 * real `flights()`, retried under a policy of two tries, a wait of 200 ms and a deadline of 1 s,
 * an answer kept 800 ms or not at all. One caller gets it, plain or fresh, at priority 0 or 1, with
 * a signal or none, and may leave; the app prefetches it (a plain get with no signal nobody reads),
 * and drops it. Each try is a request that answers or fails; its work ignores its signal, so it
 * may land after its flight ended. Time also passes to 800 ms, where a kept answer is past its
 * time and a try that fails leaves too little time to wait.
 */
import {
	always,
	can,
	eventually,
	model,
	net,
	notChecked,
	pick,
	random,
	reaches,
	state
} from 'anumana';
import type { NetRequest } from 'anumana';
import type { InFlight } from '../../src/flight.ts';
import { flights } from '../../src/flights-full.ts';
import type { Flights, Flown } from '../../src/flights.ts';
import { policy, type Policy } from '../../src/policy.ts';
import { scope, type Scope } from '../../src/scope.ts';
import { STALE } from '../../src/stale.ts';

const ATTEMPTS = 2;
const WAIT_MS = 200;
const DEADLINE_MS = 1000;
/** A kept answer's time. */
const KEEP_MS = 800;

/** What a model's runs may do: its retry policy and the choices its callers and answers have. */
class Sizes {
	readonly retry: Policy | null;
	readonly fresh: readonly [boolean, ...boolean[]];
	readonly priorities: readonly [number, ...number[]];
	/** Whether an answer asks to be kept. */
	readonly keeps: readonly [boolean, ...boolean[]];
	readonly max_flights: number;
	/** When time passes to. */
	readonly tick: number;

	constructor(
		retry: Policy | null,
		fresh: Sizes['fresh'],
		priorities: Sizes['priorities'],
		keeps: Sizes['keeps'],
		max_flights: number,
		tick: number
	) {
		this.retry = retry;
		this.fresh = fresh;
		this.priorities = priorities;
		this.keeps = keeps;
		this.max_flights = max_flights;
		this.tick = tick;
	}
}

/** One try a flight, kept answers past their time, and fresh gets, all at priority 0 (raises are
 *  the model of retries'). */
const KEPT = new Sizes(null, [false, true], [0], [true, false], 2, KEEP_MS);
/** Two tries, a wait and a deadline; nothing kept, and the caller asks plain at priority 1 (the
 *  app's prefetch asks at 0, so a caller that joins it raises it). Time passes to where a try that
 *  fails leaves too little time to wait. */
const RETRIES = new Sizes(
	policy({ attempts: ATTEMPTS, backoff: WAIT_MS, jitter: 0, deadline: DEADLINE_MS }),
	[false],
	[1],
	[false],
	2,
	DEADLINE_MS - WAIT_MS
);

interface Answer {
	keep: boolean;
}

type Out = 'waiting' | 'answered' | 'failed' | 'timedout' | 'stale';

/** A flight as the model saw it start. */
interface Flown1 {
	/** Its shared answer has not settled. */
	out: boolean;
	/** How it settled for those that wait on it, once it has. */
	settled: Out | null;
	tries: number;
	/** A try of it is out (its request has not answered). */
	trying: boolean;
	/** The highest priority it was seen at. */
	priority: number;
	/** The prefetches waiting on it. */
	pins: number;
}

/** A caller of the key: the user, or one of the app's prefetches. */
interface Caller {
	out: Out;
	/** The flight it waits on (its number from 1). */
	on: number;
	p: number;
	signal: boolean;
}

/** The real flights, one key, its callers, and every flight and try as the model saw it. */
class FlightsWorld {
	readonly #sizes: Sizes;
	#flights: Flights<void, Answer, void>;
	/** The flights the run was handed, by number from 1. */
	#seen: InFlight[] = [];
	/** The answers a flight landed with (kept is one of these). */
	#landed = new WeakSet<object>();
	#leave: AbortController | null = null;
	/** Owns the model's own timer: time passing. */
	#timers: Scope = scope();
	seen = state({
		flights: [] as Flown1[],
		caller: { out: 'answered', on: 0, p: 0, signal: false } as Caller,
		/** The prefetches still waiting, by the flight they wait on. */
		prefetches: [] as number[],
		joined_new: false,
		fresh_joined: false,
		kept_ran: false,
		failed_early: false,
		try_after_end: false,
		not_all_failed: false,
		lowered: false,
		raise_unheard: false,
		raise_heard_wrong: false,
		pin_left: false,
		/** A flight ended with no answer while a caller still held it and the app had not dropped it. */
		stale_held: false,
		not_all_timed_out: false,
		/** This step: a raise was heard by the try out. */
		raise_heard: false
	});

	constructor(sizes: Sizes) {
		this.#sizes = sizes;
		random(0);
		net.serve(this.#answer.bind(this), {
			stateless: true,
			disable: ['late bodies'],
			failures: ['fails']
		});
		this.#flights = flights({
			run: this.#run.bind(this),
			keep: FlightsWorld.#keep,
			retry: sizes.retry ?? undefined
		}) as unknown as Flights<void, Answer, void>;
		this.#timers.timeout(this.#passed.bind(this), sizes.tick);
	}

	get(): void {
		this.#new_step();
		if (this.seen.caller.out === 'waiting') return;
		const fresh = pick(...this.#sizes.fresh);
		const p = pick(...this.#sizes.priorities);
		const signal = pick(true, false);
		const before = this.#entry();
		const starts = fresh || !before.flying;
		if (!before.flying && before.kept && before.expired) this.#ended_by_app = true;
		if (starts && !fresh && before.kept && !before.expired) return this.#kept_get(p, signal);
		if (starts && this.seen.flights.length >= this.#sizes.max_flights) return;
		const n = this.seen.flights.length;
		this.#leave = signal ? new AbortController() : null;
		const caller: Caller = { out: 'waiting', on: 0, p, signal };
		this.seen.caller = caller;
		const out = this.seen.flights[this.#current() - 1];
		if (before.flight !== null && !fresh && p > before.flight.priority && out?.trying === true)
			this.#raise_due = out.tries;
		if (fresh && before.flying) this.#ended_by_app = true;
		void this.#flights
			.get(undefined, { fresh, priority: p, signal: this.#leave?.signal })
			.then(this.#heard.bind(this, caller), this.#failed.bind(this, caller));
		const started = this.seen.flights.length > n;
		if (starts && !started) this.seen.fresh_joined = true;
		if (!starts && started) this.seen.joined_new = true;
		caller.on = this.#current();
		if (this.#raise_due !== 0) this.seen.raise_unheard = true;
		this.#raise_due = 0;
		this.#watch_priority();
	}

	leave(): void {
		this.#new_step();
		if (this.seen.caller.out !== 'waiting' || this.#leave === null) return;
		this.#left_from = this.seen.caller.on;
		this.#leave.abort();
		this.#leave = null;
		this.#watch_priority();
	}

	prefetch(): void {
		this.#new_step();
		const before = this.#entry();
		if (!before.flying && before.kept && before.expired) this.#ended_by_app = true;
		if (!before.flying && (!before.kept || before.expired)) {
			if (this.seen.flights.length >= this.#sizes.max_flights) return;
		} else if (!before.flying) return;
		const n = this.#current() || this.seen.flights.length + 1;
		void this.#flights.get().then(this.#prefetched.bind(this, n), this.#prefetched.bind(this, n));
		this.seen.prefetches.push(n);
		this.seen.flights[n - 1]!.pins++;
	}

	drop(): void {
		this.#new_step();
		const e = this.#entry();
		if (!e.flying && !e.kept) return;
		this.#ended_by_app = true;
		this.#flights.drop(undefined);
	}

	/** What the key's entry holds, and each flight as the model saw it. */
	view(): unknown {
		const e = this.#entry();
		return {
			flying: e.flying,
			priority: e.flight?.priority ?? -1,
			kept: e.kept ? [e.answer!.keep, e.expired] : null
		};
	}

	one_flight(): boolean {
		return this.seen.flights.filter(FlightsWorld.#is_out).length <= 1;
	}

	kept_is_an_answer(): boolean {
		const e = this.#entry();
		return !e.kept || (e.answer !== null && this.#landed.has(e.answer as object));
	}

	no_caller_hangs(): boolean {
		const c = this.seen.caller;
		if (c.out === 'waiting' && c.on !== this.#current()) return false;
		return this.seen.prefetches.every(this.#on_flight_out.bind(this));
	}

	last_out_stops(): boolean {
		return this.seen.flights.every(this.#out_has_a_caller.bind(this));
	}

	caller_hears(): boolean {
		return this.seen.caller.out !== 'waiting' && this.seen.prefetches.length === 0;
	}

	raised_to_callers(): boolean {
		const c = this.seen.caller;
		const e = this.#entry();
		const f = this.seen.flights[c.on - 1];
		if (c.out !== 'waiting' || f === undefined || !f.out || e.flight === null) return true;
		return e.flight.priority >= c.p;
	}

	fresh_starts(): boolean {
		return !this.seen.fresh_joined;
	}

	plain_joins(): boolean {
		return !this.seen.joined_new && !this.seen.kept_ran;
	}

	kept_beside(): boolean {
		return this.#kept_before === null || this.#ended_by_app || this.#entry().kept;
	}

	fails_after_last_try(): boolean {
		return !this.seen.failed_early;
	}

	no_try_after_end(): boolean {
		return !this.seen.try_after_end;
	}

	failure_to_all(): boolean {
		return !this.seen.not_all_failed;
	}

	timeout_to_all(): boolean {
		return !this.seen.not_all_timed_out;
	}

	never_lowered(): boolean {
		return !this.seen.lowered;
	}

	stale_only_when_left(): boolean {
		return !this.seen.stale_held;
	}

	held_until_lands(): boolean {
		return !this.seen.pin_left;
	}

	raise_heard(): boolean {
		return !this.seen.raise_unheard;
	}

	only_the_try_out(): boolean {
		return !this.seen.raise_heard_wrong;
	}

	fresh_beside(): boolean {
		const e = this.#entry();
		return e.flying && e.kept && !e.expired;
	}

	raise_heard_witness(): boolean {
		return this.seen.raise_heard;
	}

	/** The witness says what happened in this step only: kept, it would split every later state in two. */
	#new_step(): void {
		this.seen.raise_heard = false;
		this.#forget_finished();
		const e = this.#entry();
		this.#kept_before = e.kept && !e.expired ? e.answer : null;
		this.#ended_by_app = false;
		this.#left_from = 0;
		this.#watch_priority();
	}

	/** A flight that ended, with nobody on it and no try out, and a caller that heard, say nothing
	 *  more: forgotten, they split no state. */
	#forget_finished(): void {
		const c = this.seen.caller;
		if (c.out !== 'waiting' && c.on !== 0)
			this.seen.caller = { out: 'answered', on: 0, p: 0, signal: false };
		const flights = this.seen.flights;
		for (let i = 0; i < flights.length; i++) {
			const f = flights[i]!;
			if (f.out || f.trying || f.pins > 0 || f.tries === 0) continue;
			if (this.seen.caller.on === i + 1) continue;
			flights[i] = { out: false, settled: null, tries: 0, trying: false, priority: 0, pins: 0 };
		}
	}

	/** The kept answer, not past its time, as this step began. */
	#kept_before: Answer | null = null;
	/** This step the app ended what the key held: a drop, or a fresh get in place of a flight out
	 *  (or a get that found the kept answer past its time). */
	#ended_by_app = false;

	/** A plain get that finds a kept answer not past its time: it answers with it, and runs nothing. */
	#kept_get(p: number, signal: boolean): void {
		const n = this.seen.flights.length;
		const caller: Caller = { out: 'waiting', on: 0, p, signal };
		this.seen.caller = caller;
		void this.#flights.get(undefined, { priority: p }).then(this.#heard.bind(this, caller));
		if (this.seen.flights.length > n) this.seen.kept_ran = true;
	}

	#entry(): {
		flying: boolean;
		flight: (InFlight & { _seen?: number }) | null;
		kept: boolean;
		answer: Answer | null;
		expired: boolean;
	} {
		const inside = this.#flights as unknown as Flown<void, Answer, void>;
		const e = inside._entries.get(undefined);
		if (e === undefined)
			return { flying: false, flight: null, kept: false, answer: null, expired: false };
		const held = e.held;
		return {
			flying: e.flight !== null,
			flight: e.flight,
			kept: held !== null,
			answer: (held?.answer as Answer | undefined) ?? null,
			expired: held !== null && performance.now() >= held.until
		};
	}

	/** The number of the flight out, as the run first saw it (0: none). */
	#current(): number {
		const f = this.#entry().flight;
		return f === null ? 0 : this.#seen.indexOf(f) + 1;
	}

	/** The flight the caller left this step (0: none): it no longer holds it. */
	#left_from = 0;

	/** The try that must hear the raise the get running now makes (0: none). */
	#raise_due = 0;

	/** A flight's priority, as it is now, never below what it was. */
	#watch_priority(): void {
		const n = this.#current();
		const f = this.seen.flights[n - 1];
		const flight = this.#seen[n - 1];
		if (f === undefined || flight === undefined) return;
		if (flight.priority < f.priority) this.seen.lowered = true;
		f.priority = Math.max(f.priority, flight.priority);
	}

	#run(_input: void, _signal: AbortSignal, flight: InFlight): Promise<Answer> {
		let n = this.#seen.indexOf(flight) + 1;
		if (n === 0) {
			n = this.#seen.push(flight);
			this.seen.flights.push({
				out: true,
				settled: null,
				tries: 0,
				trying: false,
				priority: flight.priority,
				pins: 0
			});
			const shared = (flight as unknown as { shared: Promise<unknown> }).shared;
			shared.then(this.#settled.bind(this, n), this.#settled_failed.bind(this, n));
		}
		const f = this.seen.flights[n - 1]!;
		if (!f.out) this.seen.try_after_end = true;
		const t = ++f.tries;
		f.trying = true;
		flight.onRaise(this.#raised.bind(this, n, t));
		// (the work ignores its signal: it lands even after its flight ended)
		return fetch('/try')
			.then(FlightsWorld.#json)
			.then(this.#tried.bind(this, n, true), this.#try_failed.bind(this, n));
	}

	#tried(n: number, _ok: boolean, answer: Answer): Answer {
		this.#new_step();
		this.seen.flights[n - 1]!.trying = false;
		return answer;
	}

	#try_failed(n: number, error: unknown): never {
		this.#new_step();
		this.seen.flights[n - 1]!.trying = false;
		throw error;
	}

	#raised(n: number, t: number): void {
		const f = this.seen.flights[n - 1]!;
		if (t !== f.tries || !f.trying || n !== this.#current()) this.seen.raise_heard_wrong = true;
		if (t === this.#raise_due) this.#raise_due = 0;
		this.seen.raise_heard = true;
	}

	#settled(n: number, value: unknown): void {
		const f = this.seen.flights[n - 1]!;
		f.out = false;
		f.trying = false;
		f.settled = value === STALE ? 'stale' : 'answered';
		if (value !== STALE) this.#landed.add(value as object);
		const c = this.seen.caller;
		const pinned = f.pins > 0 || (c.out === 'waiting' && c.on === n && !c.signal);
		if (value === STALE && pinned && !this.#ended_by_app) this.seen.pin_left = true;
		const held = f.pins > 0 || (c.out === 'waiting' && c.on === n && this.#left_from !== n);
		if (value === STALE && held && !this.#ended_by_app) this.seen.stale_held = true;
	}

	#settled_failed(n: number, error: unknown): void {
		const f = this.seen.flights[n - 1]!;
		f.out = false;
		f.trying = false;
		f.settled = FlightsWorld.#failure(error);
		const attempts = this.#sizes.retry?.attempts ?? 1;
		if (f.settled === 'failed' && f.tries < attempts) this.seen.failed_early = true;
	}

	#heard(caller: Caller, value: unknown): void {
		this.#after(caller, value === STALE ? 'stale' : 'answered');
	}

	#failed(caller: Caller, error: unknown): void {
		this.#after(caller, FlightsWorld.#failure(error));
	}

	/** A caller heard: a flight that failed or ran out of time tells every caller so. */
	#after(caller: Caller, out: Out): void {
		caller.out = out;
		const f = this.seen.flights[caller.on - 1];
		if (f === undefined || f.settled === null) return;
		if (f.settled === 'failed' && out !== 'failed') this.seen.not_all_failed = true;
		if (f.settled === 'timedout' && out !== 'timedout') this.seen.not_all_timed_out = true;
	}

	#prefetched(n: number, value: unknown): void {
		this.seen.prefetches.splice(this.seen.prefetches.indexOf(n), 1);
		const f = this.seen.flights[n - 1]!;
		f.pins--;
		const out =
			value === STALE
				? 'stale'
				: value instanceof Error
					? FlightsWorld.#failure(value)
					: 'answered';
		if (f.settled === 'failed' && out !== 'failed') this.seen.not_all_failed = true;
		if (f.settled === 'timedout' && out !== 'timedout') this.seen.not_all_timed_out = true;
	}

	#passed(): void {
		this.#new_step();
	}

	/** It is the flight out: the key's entry is still on it. */
	#on_flight_out(n: number): boolean {
		return n === this.#current();
	}

	#out_has_a_caller(f: Flown1, i: number): boolean {
		if (!f.out) return true;
		const c = this.seen.caller;
		return f.pins > 0 || (c.out === 'waiting' && c.on === i + 1);
	}

	#answer(_request: NetRequest): { json: Answer } {
		return { json: { keep: pick(...this.#sizes.keeps) } };
	}

	static #keep(this: void, answer: Answer): number {
		return answer.keep === false ? 0 : KEEP_MS;
	}

	static #is_out(this: void, f: Flown1): boolean {
		return f.out;
	}

	static #failure(this: void, error: unknown): Out {
		return error instanceof DOMException && error.name === 'TimeoutError' ? 'timedout' : 'failed';
	}

	static #json(this: void, response: Response): Promise<Answer> {
		return response.json() as Promise<Answer>;
	}
}

/** The rules every flights model is held to. */
function rules(w: FlightsWorld): void {
	state(w.view.bind(w), 'entry');
	can('the caller gets the key', w.get.bind(w));
	can('the caller leaves', w.leave.bind(w));
	can('the app prefetches the key', w.prefetch.bind(w));
	can('the app drops the key', w.drop.bind(w));
	always('at most one flight is out', w.one_flight.bind(w));
	always('only an answer a flight landed with is kept', w.kept_is_an_answer.bind(w));
	always('a waiting caller waits on a flight out', w.no_caller_hangs.bind(w));
	always('a flight out has a caller', w.last_out_stops.bind(w));
	always(
		'the flight out is at the priority of each caller waiting on it',
		w.raised_to_callers.bind(w)
	);
	always(
		'a fresh get waits on a flight of its own, beside the kept answer',
		w.fresh_starts.bind(w)
	);
	always(
		'a plain get joins the flight out, or gives the kept answer and runs nothing',
		w.plain_joins.bind(w)
	);
	always('the kept answer stays while flights start and end', w.kept_beside.bind(w));
	always('a flight fails only on its last try', w.fails_after_last_try.bind(w));
	always('no try starts after its flight ended or ran out of time', w.no_try_after_end.bind(w));
	always('every caller of a flight that fails gets the failure', w.failure_to_all.bind(w));
	always(
		'every caller of a flight that ran out of time gets the timeout',
		w.timeout_to_all.bind(w)
	);
	always('a flight’s priority is never lowered', w.never_lowered.bind(w));
	always('a caller with no signal holds its flight until it lands', w.held_until_lands.bind(w));
	always(
		'a flight ends with no answer only when its callers left it or the app dropped it',
		w.stale_only_when_left.bind(w)
	);
	always('a raise made while a try is out is heard by that try', w.raise_heard.bind(w));
	always('only the try out hears a raise', w.only_the_try_out.bind(w));
	eventually('every waiting caller hears its answer', w.caller_hears.bind(w));
}

/** What neither model checks. */
const NEITHER = [
	'the work never landing (shared_never_lands): it is the environment, not a source edit',
	'two callers with signals (a caller who leaves while another waits), and more than one caller of the user’s',
	'max, weigh and other keys (FlightsRoom), and a world (FlightsWorld)',
	'jitter, a backoff that doubles, and work that throws before it returns'
] as const;

function kept(): void {
	const w = new FlightsWorld(KEPT);
	rules(w);
	reaches('a fresh flight is out beside a kept answer', w.fresh_beside.bind(w));
	notChecked(
		...NEITHER,
		'retries, waits, deadlines and raises: the model of retries has them',
		'a third flight'
	);
}

function retries(): void {
	const w = new FlightsWorld(RETRIES);
	rules(w);
	reaches('a try out hears a raise', w.raise_heard_witness.bind(w));
	notChecked(...NEITHER, 'kept answers and fresh gets: the model of kept answers has them');
}

model('flights', { steps: 7, failures: 1 }, kept);
model('flights: retries', { steps: 7, failures: 2 }, retries);
