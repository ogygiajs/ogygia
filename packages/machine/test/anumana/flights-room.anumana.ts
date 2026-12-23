/**
 * FlightsRoom (internal/formal/designs/FlightsRoom.tla, promises/FlightsRoomPromise.tla) on the
 * real `flights()` with a keep of 10 ms, `max` 2 and `weigh`: one caller gets the keys, the app
 * revalidates a key it keeps, and time passes in two ticks of 5 ms. Each flight is a request whose
 * answer has a weight, so it always lands, in every order. One model has two keys and every
 * weight; the other three keys of weight 1, for which answer goes to make room.
 */
import { always, can, eventually, model, net, notChecked, pick, reaches, state } from 'anumana';
import type { NetRequest } from 'anumana';
import { flights } from '../../src/flights-full.ts';
import type { Flights, Flown } from '../../src/flights.ts';
import { scope, type Scope } from '../../src/scope.ts';
import { STALE } from '../../src/stale.ts';

type Key = 'k1' | 'k2' | 'k3';
const MAX = 2;
const KEEP_MS = 10;
/** Time passes in ticks of half a keep, at most twice in a run. */
const TICK_MS = 5;
const TICKS = 2;

interface Answer {
	w: number;
}

/** The keys a run gets, and the weights an answer may have. */
class Sizes {
	readonly keys: readonly [Key, ...Key[]];
	readonly weights: readonly [number, ...number[]];

	constructor(keys: Sizes['keys'], weights: Sizes['weights']) {
		this.keys = keys;
		this.weights = weights;
	}
}

/** Two keys, every weight (3 is heavier than `max`), and the app revalidating. */
const ROOM = new Sizes(['k1', 'k2'], [1, 2, 3]);
/** Three keys of weight 1: which answer goes to make room. */
const ORDER = new Sizes(['k1', 'k2', 'k3'], [1]);

/** What a key's entry holds, as the room reads it. */
interface Held {
	/** The kept answer's weight; 0 for none. */
	w: number;
	flying: boolean;
	/** Its place in the order of use: 0 for the least recently used kept answer. */
	rank: number;
	until: number;
}

/** A flight's answer landing, and the keys as they were just before it. */
interface Landing {
	k: Key;
	w: number;
	/** Kept as it landed: not heavier than `max`. */
	kept: boolean;
	/** The keys in the order they were used before it landed, least recent first. */
	uses: Key[];
	now: number;
	before: Record<string, Held>;
}

const NONE: Held = { w: 0, flying: false, rank: -1, until: 0 };

/** The real flights, one caller, and what each landing changed. */
class RoomWorld {
	readonly #sizes: Sizes;
	#flights: Flights<Key, Answer, Key>;
	/** Owns the model's own timer: a keep's time passing. */
	#timers: Scope = scope();
	seen = state({
		caller: 'idle' as 'idle' | 'waiting' | 'answered' | 'stale',
		ticks: 0,
		/** The keys in the order their answers were used (kept as it landed, or given by a get), least recent first. */
		uses: [] as Key[],
		expired_given: false,
		/** The landing of this step, if any. */
		last: null as Landing | null
	});

	constructor(sizes: Sizes) {
		this.#sizes = sizes;
		net.serve(this.#answer.bind(this), { stateless: true, disable: ['late bodies'] });
		this.#flights = flights({
			run: this.#run.bind(this),
			keep: KEEP_MS,
			max: MAX,
			weigh: this.#weigh.bind(this)
		}) as Flights<Key, Answer, Key>;
		this.#timers.timeout(this.#ticked.bind(this), TICK_MS);
	}

	get(): void {
		this.#new_step();
		if (this.seen.caller === 'waiting') return;
		const k = pick(...this.#sizes.keys);
		const before = this.#held(k);
		const now = performance.now();
		this.seen.caller = 'waiting';
		void this.#flights.get(k).then(this.#heard.bind(this));
		const after = this.#held(k);
		if (before.flying || before.w === 0 || after.flying) return;
		if (before.until <= now) this.seen.expired_given = true;
		this.#used(k);
	}

	revalidate(): void {
		this.#new_step();
		const now = performance.now();
		const kept = this.#sizes.keys.filter(this.#revalidates.bind(this, now));
		if (kept.length === 0) return;
		void this.#flights.get(pick(...(kept as [Key, ...Key[]])), { fresh: true });
	}

	view(): Record<string, Held> {
		const inside = this.#flights as unknown as Flown<Key, Answer, Key>;
		const entries = [...inside._entries.entries()];
		const used = entries.map(RoomWorld.#use_count).toSorted(RoomWorld.#ascending);
		const out: Record<string, Held> = {};
		for (const [key, e] of entries)
			out[String(key)] = {
				w: e.held?.weight ?? 0,
				flying: e.flight !== null,
				rank: e.held === null ? -1 : used.indexOf(e.used),
				until: e.held?.until ?? 0
			};
		return out;
	}

	within_max(): boolean {
		const inside = this.#flights as unknown as Flown<Key, Answer, Key>;
		return inside._weight <= MAX && Object.values(this.view()).reduce(RoomWorld.#add, 0) <= MAX;
	}

	too_heavy_kept_not(): boolean {
		const l = this.seen.last;
		if (l === null || l.w <= MAX) return true;
		return this.#sizes.keys.every(this.#weight_unchanged.bind(this, l));
	}

	expired_first(): boolean {
		const l = this.seen.last;
		if (l === null || this.#room(l).length === 0) return true;
		return !this.#sizes.keys.some(this.#expired_left.bind(this, l));
	}

	least_recent_first(): boolean {
		const l = this.seen.last;
		if (l === null) return true;
		const left = this.#sizes.keys.filter(this.#stays_free.bind(this, l));
		return this.#room(l).every(this.#used_before_all.bind(this, l, left));
	}

	kept_beside(): boolean {
		const l = this.seen.last;
		return l === null || this.#sizes.keys.every(this.#beside_stays.bind(this, l));
	}

	not_past_its_time(): boolean {
		return !this.seen.expired_given;
	}

	caller_hears(): boolean {
		return this.seen.caller !== 'waiting';
	}

	room_made(): boolean {
		const l = this.seen.last;
		return l !== null && this.#room(l).length > 0;
	}

	/** The landing says what happened in this step only: kept, it would split every later state in two. */
	#new_step(): void {
		this.seen.last = null;
	}

	#held(k: Key): Held {
		return this.view()[k] ?? NONE;
	}

	#revalidates(now: number, k: Key): boolean {
		const h = this.#held(k);
		return h.w > 0 && !h.flying && h.until > now;
	}

	/** The keys let go to make room as `l` landed: kept before (or as it landed), gone after, and not past their time. */
	#room(l: Landing): Key[] {
		return this.#sizes.keys.filter(this.#let_go_for_room.bind(this, l));
	}

	#let_go_for_room(l: Landing, j: Key): boolean {
		if (j === l.k) return l.kept && this.#held(j).w === 0;
		const b = l.before[j] ?? NONE;
		return b.w > 0 && b.until > l.now && this.#held(j).w === 0;
	}

	#expired_left(l: Landing, j: Key): boolean {
		const a = this.#held(j);
		return j !== l.k && a.w > 0 && !a.flying && a.until <= l.now;
	}

	#stays_free(l: Landing, j: Key): boolean {
		const a = this.#held(j);
		return j !== l.k && a.w > 0 && !a.flying;
	}

	/** The answer that just landed is the most recently used of all. */
	#used_before_all(l: Landing, left: readonly Key[], gone: Key): boolean {
		const rank = gone === l.k ? Infinity : l.uses.indexOf(gone);
		return left.every(RoomWorld.#used_after.bind(undefined, l, rank));
	}

	#weight_unchanged(l: Landing, j: Key): boolean {
		return this.#held(j).w === (l.before[j] ?? NONE).w;
	}

	/** Another key's landing never takes an answer kept beside a flight out. */
	#beside_stays(l: Landing, j: Key): boolean {
		const b = l.before[j] ?? NONE;
		return j === l.k || !(b.w > 0 && b.flying) || this.#held(j).w === b.w;
	}

	#run(k: Key, signal: AbortSignal): Promise<Answer> {
		return fetch(`/${k}`, { signal }).then(RoomWorld.#json).then(this.#arrived.bind(this));
	}

	/** A new landing: what the step before it left says nothing about this one. */
	#arrived(answer: Answer): Answer {
		this.#new_step();
		return answer;
	}

	#used(k: Key): void {
		this.seen.uses = [...this.seen.uses.filter(RoomWorld.#other.bind(undefined, k)), k];
	}

	#weigh(answer: Answer, k: Key): number {
		const kept = answer.w <= MAX;
		this.seen.last = {
			k,
			w: answer.w,
			kept,
			uses: [...this.seen.uses],
			now: performance.now(),
			before: this.view()
		};
		if (kept) this.#used(k);
		return answer.w;
	}

	#heard(value: unknown): void {
		this.seen.caller = value === STALE ? 'stale' : 'answered';
	}

	#ticked(): void {
		this.#new_step();
		if (++this.seen.ticks < TICKS) this.#timers.timeout(this.#ticked.bind(this), TICK_MS);
	}

	#answer(_request: NetRequest): { json: Answer } {
		return { json: { w: pick(...this.#sizes.weights) } };
	}

	static #json(this: void, response: Response): Promise<Answer> {
		return response.json() as Promise<Answer>;
	}

	static #use_count(this: void, [, e]: [unknown, { used: number }]): number {
		return e.used;
	}

	static #other(this: void, k: Key, j: Key): boolean {
		return j !== k;
	}

	static #used_after(this: void, l: Landing, rank: number, j: Key): boolean {
		return l.uses.indexOf(j) > rank;
	}

	static #ascending(this: void, a: number, b: number): number {
		return a - b;
	}

	static #add(this: void, sum: number, h: Held): number {
		return sum + h.w;
	}
}

/** The rules every size of run is held to. */
function rules(w: RoomWorld): void {
	state(w.view.bind(w), 'entries');
	always(`the weight kept is at most ${MAX}`, w.within_max.bind(w));
	always(
		'an answer heavier than max is not kept, and lets nothing go',
		w.too_heavy_kept_not.bind(w)
	);
	always('room is made from the answers past their time first', w.expired_first.bind(w));
	always(
		'then from the least recently used, never one beside a flight out',
		w.least_recent_first.bind(w)
	);
	always('an answer kept beside a flight out stays while it is out', w.kept_beside.bind(w));
	always('a get never answers with a kept answer past its time', w.not_past_its_time.bind(w));
	eventually('the caller hears its answer', w.caller_hears.bind(w));
}

function room(): void {
	const w = new RoomWorld(ROOM);
	can('the caller gets a key', w.get.bind(w));
	can('the app revalidates a key it keeps', w.revalidate.bind(w));
	rules(w);
	reaches('an answer kept past max makes room from one not past its time', w.room_made.bind(w));
	notChecked(
		'the work of a fresh flight never landing (beside_never_lands): it is the environment, not a source edit',
		'callers with a signal, failures, retries and priorities (Flights), and a world (FlightsWorld)',
		"an answer not kept (keep 0, or made from the answer), and a caller's own fresh get",
		'more than one caller, more than two keys with weights above 1 (the model of three has weight 1), or more than two ticks'
	);
}

function order(): void {
	const w = new RoomWorld(ORDER);
	can('the caller gets a key', w.get.bind(w));
	rules(w);
	notChecked(
		'weights above 1 and revalidating: the model of two keys has them',
		'more than one caller, more than three keys, or more than two ticks'
	);
}

model('flights room', { steps: 8 }, room);
model('flights room: three keys', { steps: 9 }, order);
