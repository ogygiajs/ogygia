/**
 * A keyed store that is always bounded, always owned, and says when it lets a value go.
 *
 *   const pages = cache<string, string>({
 *     max: 5_000_000,                          // the most total weight it keeps (required)
 *     weigh: (html) => html.length,            // default 1: max then counts values
 *     keep: 60_000,                            // ms a value stays (or made from the value and key)
 *     owner: request,                          // a scope: its end ends the cache
 *     onEvict: (href, html, why) => {}         // 'age' | 'size' | 'delete' | 'end'
 *   });
 *   pages.set('/docs', html);
 *   pages.get('/docs'); // a use: the least recently used go first past max
 *
 * - `max` has no default, and is a finite number: a cache is bounded (`Infinity` throws in dev; in
 *   production the cache is refused, keeps nothing, and `machine_bad_option` is printed).
 *   Past it, the expired go first ('age'), then the least recently used ('size'). A `get` is a use,
 *   a `peek` is not. A value heavier than `max` (or whose weight or age is not a number of 0 or
 *   more), or one only pinned values could make room for, is not kept: `set` says `false`, nothing
 *   goes for size, and what the key held stays.
 * - `keep`: how long a value stays, in ms (default `Infinity`; 0 keeps nothing). The ages are kept
 *   by one timer of the cache's own scope, for the value due first.
 * - `onEvict(key, value, why)` hears every value that goes, after the cache let it go, in the order
 *   they went: 'age' (past its keep), 'size' (past max), 'delete' (`delete`, `clear`, or a `set`
 *   that replaced it with another value: the same value set again stays, its age starting over), 'end' (the owner ended, or the cache was disposed). A notice that throws is
 *   reported (`machine_evict_failed`) and the others still run. A `set` or `delete` inside a notice
 *   is a normal call: what it lets go is heard after the notices already due.
 * - Owned: by `owner` (its end ends the cache), or by itself (`[Symbol.dispose]`, for a scope to
 *   adopt). An ended cache keeps nothing: `set` says `false`, every read finds nothing.
 * - Freshness: with a `world`, each value carries the stamp it was made at (`set(key, value,
 *   { stamp })`, default the world now), and a value made before the one a key holds never
 *   replaces it.
 */
import { bug } from 'anumana/code';
import { DEV } from 'esm-env';
import { clock } from './ports.ts';
import { bad_option, machine_error, report } from './messages.ts';
import { DISPOSE, Life, MAX_TIMEOUT_MS, type Scope } from './scope.ts';
import type { World } from './world.ts';

const RULES =
	import.meta.env?.DEV || (typeof __OGYGIA_RULES__ !== 'undefined' ? __OGYGIA_RULES__ : false);

/** Why a value left a cache. */
export type EvictWhy = 'age' | 'size' | 'delete' | 'end';

export interface CacheOptions<K, V> {
	/** Names the cache in messages. Default `cache`. */
	name?: string;
	/** The most total weight it keeps: a finite number more than 0. Required. */
	max: number;
	/** A value's weight against `max` (bytes, say). Default 1: `max` then counts values. */
	weigh?: (value: V, key: K) => number;
	/** How long a value stays, in ms: a number, or made from the value and key. 0 keeps nothing.
	 *  Default `Infinity`. */
	keep?: number | ((value: V, key: K) => number);
	/** Hears each value that leaves, after it left (see the module's comment). */
	onEvict?: (key: K, value: V, why: EvictWhy) => void;
	/** The scope it lives in: when it ends, the cache ends, and every value is noticed 'end'. */
	owner?: Scope | Life;
	/** The world its values are made in: a value made before the one a key holds never replaces it. */
	world?: World<never> | World<unknown>;
	/** A value in use now: it counts against `max`, but is never let go for size (the next least
	 *  recently used goes instead). Bound or still-loading values, say. */
	pinned?: (value: V, key: K) => boolean;
}

export interface SetOptions {
	/** When the value was made (`world.stamp()` when its work started). Default: the world now. */
	stamp?: number;
	/** How long this value stays, in ms, in place of the cache's `keep` (the caller knows it already:
	 *  the cache's own is not asked). */
	keep?: number;
}

export interface Cache<K, V> {
	/** The value for `key`, as a use (it becomes the most recently used). */
	get(key: K): V | undefined;
	/** The value for `key`, without counting as a use. */
	peek(key: K): V | undefined;
	/** `key` holds a value (not past its age). */
	has(key: K): boolean;
	/** Keeps `value` for `key`: `false` when it was not kept (too heavy, room only pinned values
	 *  could make, kept for 0 ms, made before what the key holds, or the cache ended), and then
	 *  what the key held stays. */
	set(key: K, value: V, options?: SetOptions): boolean;
	/** Lets `key` go (noticed 'delete'): whether it held a value. */
	delete(key: K): boolean;
	/** Lets every value go, oldest first (each noticed 'delete'). */
	clear(): void;
	/** The live values, least recently used first (not a use). */
	entries(): Array<[K, V]>;
	/** How many values it holds. */
	readonly size: number;
	/** Their total weight. */
	readonly weight: number;
	/** Ends it: every value noticed 'end', and nothing kept after. */
	[Symbol.dispose](): void;
}

export type Held<V> = { value: V; weight: number; until: number; stamp: number };

/** No key (a key may be any value, `undefined` too). */
export const NO_KEY = {};

/** The least time between two sweeps of the ages, in ms. */
const SWEEP_MS = 1000;

/** A keyed store, bounded and owned (see the module's comment). */
export function cache<K, V>(o: CacheOptions<K, V>): Cache<K, V> {
	if (typeof o !== 'object' || o === null) throw bad_option('max', o, 'a number more than 0');
	// a bound is a finite number more than 0: Infinity is no bound. In dev it throws; in production
	// the cache is refused (it keeps nothing) and the code is printed
	const refused = refused_max(o);
	if (refused !== null) {
		if (DEV) throw machine_error('machine_bad_option', refused);
		report('machine_bad_option', refused);
	}
	check_keep(o);
	return new Store(o, refused !== null);
}

/** @internal Why `max` is no bound (null: it is one), as {@link cache} refuses it. */
export function refused_max<K, V>(
	o: CacheOptions<K, V>
): { option: string; value: string; rule: string } | null {
	const max = o.max;
	if (typeof max === 'number' && max > 0 && Number.isFinite(max)) return null;
	return { option: 'max', value: String(max), rule: 'a finite number more than 0' };
}

function check_keep<K, V>(o: CacheOptions<K, V>): void {
	const keep = o.keep ?? Infinity;
	if (typeof keep !== 'function' && !(typeof keep === 'number' && keep >= 0))
		throw bad_option('keep', keep, 'a time in ms of 0 or more, or a function that makes one');
}

/** {@link cache}'s checks of its options alone, as dev runs them: `machine_bad_option` for one it
 *  refuses. */
export function check_cache<K, V>(o: CacheOptions<K, V>): void {
	const refused = refused_max(o);
	if (refused !== null) throw machine_error('machine_bad_option', refused);
	check_keep(o);
}

/** {@link cache} for options its caller's build checked ({@link check_cache}, run on a literal). */
export function trusted_cache<K, V>(o: CacheOptions<K, V>): Cache<K, V> {
	return new Store(o, false);
}

/** A cache as flights holds it: also the newest key and what it holds, so a use of the newest
 *  value is answered in place (machine-internal; not in the package's exports). */
export interface CacheStore<K, V> extends Cache<K, V> {
	readonly _newest: unknown;
	readonly _newest_h: Held<V> | undefined;
}

/** A cache, with its newest readable (see {@link CacheStore}). */
export function cache_store<K, V>(o: CacheOptions<K, V>): CacheStore<K, V> {
	return new Store(o, false);
}

/**
 * The cache itself. A class: its methods are made once, so a cache costs a few fields to make
 * (flights and collections each make one), and a read is a method call on a known shape.
 */
function fire(store: Store<unknown, unknown>): void {
	store._fire();
}

class Store<K, V> implements CacheStore<K, V> {
	_max: number;
	_keep: number | ((value: V, key: K) => number);
	_name: string;
	_weigh: ((value: V, key: K) => number) | undefined;
	_on_evict: ((key: K, value: V, why: EvictWhy) => void) | undefined;
	_pinned: ((value: V, key: K) => boolean) | undefined;
	_world: World<unknown> | undefined;
	/** Least recently used first. */
	_held = new Map<K, Held<V>>();
	/** The key set or used last, and what it holds: `_held`'s last, so its use moves nothing and
	 *  needs no lookup. Every way a value leaves `_held` forgets it (`NO_KEY`). */
	_newest: unknown = NO_KEY;
	_newest_h: Held<V> | undefined = undefined;
	_weight = 0;
	/** The age timer's stop (`null`: none set), and when it fires (`Infinity`: none set). */
	_stop_timer: Life | null = null;
	_timer_at = Infinity;
	/** When the timer last swept (`-Infinity`: never). */
	_swept_at = -Infinity;
	_ages = false;
	/** Notices due, and whether they are being told (a notice's own set or delete queues behind). */
	_due: Array<[K, V, EvictWhy]> = [];
	_telling = false;
	_life: Life;

	constructor(o: CacheOptions<K, V>, refused: boolean) {
		this._max = refused ? 1 : o.max;
		this._keep = o.keep ?? Infinity;
		this._name = o.name ?? 'cache';
		this._weigh = o.weigh;
		this._on_evict = o.onEvict;
		this._pinned = o.pinned;
		this._world = o.world as World<unknown> | undefined;
		const l = (this._life = o.owner === undefined ? new Life() : (o.owner as Life).child());
		l.defer(() => this._let_all_go('end'));
		if (refused) l.close();
	}

	get size(): number {
		return this._held.size;
	}

	get weight(): number {
		return this._weight;
	}

	/** Lets every value past its age go (but `except`'s, which a set is replacing). */
	_sweep(now: number, except?: K): void {
		if (!this._ages) return;
		const held = this._held;
		const noticed = this._on_evict !== undefined;
		// (each entry read by index, not taken apart: the walk is over every value)
		for (const e of held) {
			const h = e[1];
			if (h.until > now) continue;
			const key = e[0];
			if (except !== undefined && key === except) continue;
			held.delete(key);
			if (key === this._newest) this._newest = NO_KEY;
			this._weight -= h.weight;
			if (noticed) this._due.push([key, h.value, 'age']);
		}
	}

	/** Room for `weight` in place of what `key` holds: past max, the expired go first, then the
	 *  least recently used that are not pinned. When those cannot make the room, none goes for
	 *  size and the answer is `false`. */
	_room_for(now: number, key: K, weight: number, h0: Held<V> | undefined): boolean {
		const room = this._max - weight + (h0 === undefined ? 0 : h0.weight);
		let over = this._weight - room;
		if (over <= 0) return true;
		// (not `key`'s own: the set replaces it, whatever its age, noticed 'delete')
		if (!bug('cache_size_before_age')) {
			this._sweep(now, key);
			over = this._weight - room;
			if (over <= 0) return true;
		}
		const held = this._held;
		const in_use = this._pinned;
		const go: K[] = [];
		for (const [k, h] of bug('mru_first') ? [...held].reverse() : held) {
			if (k === key || (!bug('size_takes_pinned') && in_use !== undefined && in_use(h.value, k)))
				continue;
			go.push(k);
			over -= h.weight;
			if (over <= 0) break;
		}
		if (over > 0) return false;
		const noticed = this._on_evict !== undefined;
		for (const k of go) {
			const h = held.get(k)!;
			held.delete(k);
			if (k === this._newest) this._newest = NO_KEY;
			this._weight -= h.weight;
			if (noticed) this._due.push([k, h.value, 'size']);
		}
		return true;
	}

	/** The age timer, set to fire at `at`. */
	_set_timer(at: number, now: number): void {
		this._stop();
		const l = this._life;
		if (l.closed) return;
		this._timer_at = at;
		const t = (this._stop_timer = l.child());
		t.later(fire, Math.min(Math.max(at - now, 0), MAX_TIMEOUT_MS), this as Store<unknown, unknown>);
	}

	_stop(): void {
		const t = this._stop_timer;
		this._stop_timer = null;
		if (t !== null) t.close();
	}

	_fire(): void {
		this._stop();
		this._timer_at = Infinity;
		const fired = clock.mono();
		this._swept_at = fired;
		this._sweep(fired);
		// the one age timer, for the value due first
		let next = Infinity;
		for (const h of this._held.values()) if (h.until < next) next = h.until;
		// (a sweep walks every value: at most one a second, however spread the ages are. A read
		// past a value's age finds nothing all the same.)
		if (next !== Infinity && !this._life.closed)
			this._set_timer(Math.max(next, fired + SWEEP_MS), fired);
		this._tell();
	}

	_let_all_go(why: EvictWhy): void {
		const held = this._held;
		if (this._on_evict !== undefined)
			for (const [key, h] of held) this._due.push([key, h.value, why]);
		held.clear();
		this._newest = NO_KEY;
		this._weight = 0;
		this._stop();
		this._timer_at = Infinity;
		this._tell();
	}

	/** Tells the notices due, in order; a notice's own calls queue theirs behind. */
	_tell(): void {
		if (!bug('nested_tell') && this._telling) return;
		const due = this._due;
		const on_evict = this._on_evict;
		if (on_evict === undefined) {
			due.length = 0;
			return;
		}
		this._telling = true;
		try {
			for (let i = 0; i < due.length; i++) {
				const d = due[bug('tell_newest_first') ? due.length - 1 - i : i]!;
				if (bug('throw_ends_call')) on_evict(d[0], d[1], d[2]);
				else
					try {
						on_evict(d[0], d[1], d[2]);
					} catch (error) {
						if (!bug('throw_unsaid'))
							report('machine_evict_failed', { name: this._name, why: d[2] }, error);
						if (bug('notice_throw_stops_rest')) break;
					}
			}
		} finally {
			due.length = 0;
			this._telling = false;
		}
	}

	get(key: K): V | undefined {
		const is_newest = key === this._newest;
		const h = is_newest ? this._newest_h : this._held.get(key);
		if (h === undefined) return undefined;
		// (one past its age goes, noticed 'age'; a value kept for ever needs no clock)
		if (h.until !== Infinity && !(h.until > clock.mono())) {
			this._sweep(clock.mono());
			this._tell();
			return undefined;
		}
		if (!bug('get_no_use') && !is_newest) {
			const held = this._held;
			held.delete(key);
			held.set(key, h);
			this._newest = key;
			this._newest_h = h;
		}
		return h.value;
	}

	peek(key: K): V | undefined {
		if (bug('peek_uses')) {
			if (this._held.has(key)) return this.get(key);
		}
		const h = key === this._newest ? this._newest_h : this._held.get(key);
		// (a value kept for ever needs no clock)
		return h === undefined || (h.until !== Infinity && h.until <= clock.mono())
			? undefined
			: h.value;
	}

	has(key: K): boolean {
		const h = key === this._newest ? this._newest_h : this._held.get(key);
		return h !== undefined && (h.until === Infinity || h.until > clock.mono());
	}

	set(key: K, value: V, options?: SetOptions): boolean {
		if (!bug('cache_set_after_end') && this._life.closed) return false;
		const world = this._world;
		let stamp = 0;
		let ms: number | undefined;
		if (options !== undefined) {
			ms = options.keep;
			if (RULES && ms !== undefined && !(typeof ms === 'number' && ms >= 0))
				throw bad_option('keep', ms, 'a time in ms of 0 or more');
			if (options.stamp !== undefined) {
				if (RULES && world === undefined)
					throw bad_option('stamp', options.stamp, 'given only to a cache made with a world');
				stamp = options.stamp;
			} else if (world !== undefined) stamp = world.stamp();
		} else if (world !== undefined) stamp = world.stamp();
		const now = clock.mono();
		const held = this._held;
		const is_newest = key === this._newest;
		const old = is_newest ? this._newest_h : held.get(key);
		if (
			!bug('stamp_ignored') &&
			old !== undefined &&
			old.until > now &&
			(bug('stamp_refuses_equal') ? old.stamp >= stamp : old.stamp > stamp)
		)
			return false;
		if (ms === undefined) {
			const keep = this._keep;
			ms = typeof keep === 'function' ? keep(value, key) : keep;
		}
		const weigh = this._weigh;
		const weight = weigh === undefined ? 1 : weigh(value, key);
		if (!(ms > 0) || !(weight >= 0 && weight <= this._max)) return false;
		// (room to spare, the common case, needs no call)
		const over = this._weight - (this._max - weight + (old === undefined ? 0 : old.weight));
		if (!bug('no_room') && over > 0 && !this._room_for(now, key, weight, old)) {
			this._tell();
			return false;
		}
		let until = Infinity;
		if (ms !== Infinity) {
			until = now + ms;
			this._ages = true;
		}
		if (old !== undefined) {
			this._weight -= old.weight;
			// (a replace, whatever the old value's age: the key goes on holding a value. The value it
			// already holds, set again, is kept on, not let go)
			if (this._on_evict !== undefined && (bug('again_noticed') || old.value !== value))
				this._due.push([key, old.value, 'delete']);
			// (the key's record, written in place: room_for never lets `key` go, so the newest is
			// still last and stays put; any other moves to the end)
			old.value = value;
			old.weight = weight;
			old.until = until;
			old.stamp = stamp;
			if (!is_newest) {
				held.delete(key);
				held.set(key, old);
				this._newest = key;
				this._newest_h = old;
			}
		} else {
			const h = { value, weight, until, stamp };
			held.set(key, h);
			this._newest = key;
			this._newest_h = h;
		}
		this._weight += weight;
		// (the new value due before the timer: the timer moves to it, no walk of the others)
		const at = Math.max(until, this._swept_at + SWEEP_MS);
		if (!bug('timer_never_set') && at < this._timer_at) this._set_timer(at, now);
		if (this._due.length !== 0) this._tell();
		return true;
	}

	delete(key: K): boolean {
		const held = this._held;
		const h = held.get(key);
		if (h === undefined) return false;
		held.delete(key);
		if (key === this._newest) this._newest = NO_KEY;
		this._weight -= h.weight;
		if (this._on_evict !== undefined) this._due.push([key, h.value, 'delete']);
		this._tell();
		return true;
	}

	clear(): void {
		this._let_all_go('delete');
	}

	entries(): Array<[K, V]> {
		const now = clock.mono();
		const out: Array<[K, V]> = [];
		for (const [key, h] of this._held) if (h.until > now) out.push([key, h.value]);
		return out;
	}

	[DISPOSE](): void {
		this._life.close();
	}
}
