/**
 * FlightsWorld (internal/formal/designs/FlightsWorld.tla, promises/FlightsWorldPromise.tla) on the
 * real `flights()` made in a keyed `world()`, with `touches` and a keep of 10 ms made from the
 * answer. One caller gets two keys, plain or fresh; the app revalidates a key it keeps; world key
 * `x` moves, or the whole world does; and time passes one keep. Each flight is a request whose
 * answer touches `x` or nothing and is kept or not, so it lands in every order.
 */
import { always, can, eventually, model, net, notChecked, pick, reaches, state } from 'anumana';
import type { NetRequest } from 'anumana';
import { flights } from '../../src/flights-full.ts';
import type { Flights, Flown } from '../../src/flights.ts';
import { scope, type Scope } from '../../src/scope.ts';
import { STALE } from '../../src/stale.ts';
import { world, type World } from '../../src/world.ts';

type Key = 'k1' | 'k2';
const KEYS = ['k1', 'k2'] as const;
const KEEP_MS = 10;

interface Answer {
	/** It was made from world key `x`. */
	x: boolean;
	keep: boolean;
}

/** What a key's entry holds, as the move rules read it. */
interface Held {
	flying: boolean;
	/** The kept answer, if any, and whether it is past its time. */
	kept: Answer | null;
	expired: boolean;
}

const NONE: Held = { flying: false, kept: null, expired: false };

/** The real flights, its world, one caller, and what each landing and move changed. */
class WorldFlights {
	#world: World<string> = world.keyed<string>();
	#flights: Flights<Key, Answer, Key>;
	/** Owns the model's own timer: a keep's time passing. */
	#timers: Scope = scope();
	/** The answer that arrived this step, before the flights judged it (null: none). */
	#landing: { k: Key; answer: Answer; moved: boolean } | null = null;
	/** For each key's flight out: world key `x` moved since it started (read only while it is out). */
	#moved: Record<Key, boolean> = { k1: false, k2: false };
	seen = state({
		caller: 'idle' as 'idle' | 'waiting' | 'answered' | 'stale',
		on: 'k1' as Key,
		moved_given: false,
		unmoved_stale: false,
		kept_after_move: false,
		left_dropped: false,
		/** A landing this step whose world key moved while it was out. */
		stale_landing: false
	});

	constructor() {
		net.serve(this.#answer.bind(this), { stateless: true, disable: ['late bodies'] });
		this.#flights = flights({
			run: this.#run.bind(this),
			keep: WorldFlights.#keep,
			world: this.#world,
			touches: WorldFlights.#touches
		}) as Flights<Key, Answer, Key>;
		this.#timers.timeout(this.#passed.bind(this), KEEP_MS);
	}

	get(): void {
		this.#new_step();
		if (this.seen.caller === 'waiting') return;
		const k = pick(...KEYS);
		const fresh = pick(false, true);
		const before = this.#held(k);
		this.seen.caller = 'waiting';
		this.seen.on = k;
		void this.#flights.get(k, { fresh }).then(this.#heard.bind(this));
		if (fresh || !before.flying) this.#started(k);
	}

	revalidate(): void {
		this.#new_step();
		const keys = KEYS.filter(this.#revalidates.bind(this));
		if (keys.length === 0) return;
		const k = pick(...(keys as [Key, ...Key[]]));
		void this.#flights.get(k, { fresh: true });
		this.#started(k);
	}

	move(): void {
		this.#new_step();
		if (!KEYS.some(this.#holds.bind(this))) return;
		const before = KEYS.map(this.#held.bind(this));
		this.#world.bump(['x']);
		KEYS.forEach(this.#after_move.bind(this, before));
	}

	move_all(): void {
		this.#new_step();
		if (!KEYS.some(this.#holds.bind(this))) return;
		this.#world.bump();
		if (KEYS.some(this.#holds.bind(this))) this.seen.kept_after_move = true;
	}

	view(): Record<string, [Held, boolean]> {
		const out: Record<string, [Held, boolean]> = {};
		for (const k of KEYS) {
			const h = this.#held(k);
			out[k] = [h, h.flying && this.#moved[k]];
		}
		return out;
	}

	no_caller_hangs(): boolean {
		return this.seen.caller !== 'waiting' || this.#held(this.seen.on).flying;
	}

	caller_hears(): boolean {
		return this.seen.caller !== 'waiting';
	}

	moved_is_stale(): boolean {
		const l = this.#landing;
		const kept = l !== null && l.moved && this.#held(l.k).kept === l.answer;
		return !this.seen.moved_given && !kept;
	}

	unmoved_is_heard(): boolean {
		const l = this.#landing;
		const lost = l !== null && !l.moved && l.answer.keep && this.#held(l.k).kept !== l.answer;
		return !this.seen.unmoved_stale && !lost;
	}

	move_drops(): boolean {
		return !this.seen.kept_after_move;
	}

	move_leaves(): boolean {
		return !this.seen.left_dropped;
	}

	stale_landing(): boolean {
		return this.seen.stale_landing;
	}

	/** The witness says what happened in this step only: kept, it would split every later state in two. */
	#new_step(): void {
		this.#landing = null;
		this.seen.stale_landing = false;
	}

	#held(k: Key): Held {
		const inside = this.#flights as unknown as Flown<Key, Answer, Key>;
		const e = inside._entries.get(k);
		if (e === undefined) return NONE;
		const kept = (e.held?.answer as Answer | undefined) ?? null;
		const expired = e.held !== null && performance.now() >= e.held.until;
		return { flying: e.flight !== null, kept, expired };
	}

	#holds(k: Key): boolean {
		const h = this.#held(k);
		return h.flying || h.kept !== null;
	}

	#revalidates(k: Key): boolean {
		const h = this.#held(k);
		return h.kept !== null && !h.expired && !h.flying;
	}

	#started(k: Key): void {
		this.#moved[k] = false;
	}

	/** A move of `x` drops each kept answer made from it, leaves the others and each flight with
	 *  nothing kept, and every flight left out hears it. */
	#after_move(before: readonly Held[], k: Key, i: number): void {
		const b = before[i]!;
		const a = this.#held(k);
		const live = b.kept !== null && !b.expired;
		if (live && b.kept!.x && a.kept !== null) this.seen.kept_after_move = true;
		if (live && !b.kept!.x && a.kept !== b.kept) this.seen.left_dropped = true;
		if (b.flying && b.kept === null && !a.flying) this.seen.left_dropped = true;
		if (a.flying) this.#moved[k] = true;
	}

	#run(k: Key, signal: AbortSignal): Promise<Answer> {
		return fetch(`/${k}`, { signal }).then(WorldFlights.#json).then(this.#arrived.bind(this, k));
	}

	/** A flight's answer arrives, before the flights judge it. */
	#arrived(k: Key, answer: Answer): Answer {
		this.#new_step();
		const moved = answer.x && this.#moved[k];
		this.#landing = { k, answer, moved };
		if (moved) this.seen.stale_landing = true;
		return answer;
	}

	#heard(value: unknown): void {
		const k = this.seen.on;
		const stale = value === STALE;
		this.seen.caller = stale ? 'stale' : 'answered';
		const l = this.#landing;
		if (l === null || l.k !== k) return;
		if (!stale && l.moved) this.seen.moved_given = true;
		if (stale && !l.moved) this.seen.unmoved_stale = true;
	}

	#passed(): void {
		this.#new_step();
	}

	#answer(_request: NetRequest): { json: Answer } {
		return { json: { x: pick(false, true), keep: pick(true, false) } };
	}

	static #keep(this: void, answer: Answer): number {
		return answer.keep ? KEEP_MS : 0;
	}

	static #touches(this: void, answer: Answer): string[] {
		return answer.x ? ['x'] : [];
	}

	static #json(this: void, response: Response): Promise<Answer> {
		return response.json() as Promise<Answer>;
	}
}

function setup(): void {
	const w = new WorldFlights();
	state(w.view.bind(w), 'entries');
	can('the caller gets a key, plain or fresh', w.get.bind(w));
	can('the app revalidates a key it keeps', w.revalidate.bind(w));
	can('world key x moves', w.move.bind(w));
	can('the whole world moves', w.move_all.bind(w));
	always('a waiting caller waits on a flight out', w.no_caller_hangs.bind(w));
	always(
		'an answer whose world key moved while it was out is STALE for its callers and never kept',
		w.moved_is_stale.bind(w)
	);
	always(
		'an answer whose world key did not move while it was out is heard by its callers, and kept when it asks',
		w.unmoved_is_heard.bind(w)
	);
	always('a move drops each kept answer made from what it moved', w.move_drops.bind(w));
	always(
		'a move leaves the other kept answers, and each flight with nothing kept',
		w.move_leaves.bind(w)
	);
	eventually('the caller hears its answer', w.caller_hears.bind(w));
	reaches('an answer lands after its world key moved', w.stale_landing.bind(w));
	notChecked(
		'the work of a flight never landing (moved_never_lands): it is the environment, not a source edit',
		'two callers, two world keys, an answer made from two keys, or a touches that throws',
		'signals, failures, retries and priorities (Flights), and max and weigh (FlightsRoom)'
	);
}

model('flights world', { steps: 7 }, setup);
