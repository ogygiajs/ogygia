/**
 * What the two Cache models share (cache.anumana.ts, cache-stamps.anumana.ts): the real `cache()`: max 2, each value weighing 1,
 * k1's values pinned, kept 10 ms, set at a stamp of 0 or 1, its owner a real scope. Past max the
 * values past their age go first ('age'), then the least recently used not pinned ('size'); a set
 * that only pinned values could make room for answers false and lets none go for size (what went
 * for age stays gone). One age timer, for the value due first, at most one sweep a second. Time
 * passes by a timer of the model's own.
 */
import './rules-on.ts';
import {
	call,
	end,
	now,
	sleep,
	spawn,
	type CreateContext,
	type ProcHandle,
	type StepInfo,
	type Stop
} from 'anumana';
import { cache, type Cache, type EvictWhy } from '../../src/cache.ts';
import { scope, type Scope } from '../../src/scope.ts';
import { world } from '../../src/world.ts';

export type Key = 'k1' | 'k2' | 'k3';
const MAX = 2;
export const KEEP_MS = 10;
const PINNED: Key = 'k1';
/** The least time between two sweeps (src/cache.ts `SWEEP_MS`). */
const SWEEP_MS = 1000;

interface Held {
	k: Key;
	v: string;
	stamp: number;
	until: number;
}

export interface S {
	/** What it holds, least recently used first, past its age or not. */
	held: Held[];
	ended: boolean;
	/** The age timer, and when it fires (null: none). */
	timer: ProcHandle | null;
	timer_at: number | null;
	/** When the timer last swept (null: never). */
	swept_at: number | null;
	/** Notices due, told in order at the end of the call. */
	due: [Key, string, EvictWhy][];
}

/** The cache, its owner, and the model's own clock ticks. */
export class Cached {
	#owner: Scope = scope();
	#ticks: Scope = scope();
	#cache: Cache<Key, string>;

	constructor(on_evict: (k: Key, v: string, why: EvictWhy) => void) {
		this.#cache = cache<Key, string>({
			max: MAX,
			keep: KEEP_MS,
			owner: this.#owner,
			world: world(),
			pinned: Cached.#pinned,
			onEvict: on_evict
		});
	}

	get size(): number {
		return this.#cache.size;
	}

	get weight(): number {
		return this.#cache.weight;
	}

	set(key: Key, value: string, options: { stamp: number }): boolean {
		return this.#cache.set(key, value, options);
	}

	get(key: Key): string | undefined {
		return this.#cache.get(key);
	}

	peek(key: Key): string | undefined {
		return this.#cache.peek(key);
	}

	has(key: Key): boolean {
		return this.#cache.has(key);
	}

	delete(key: Key): boolean {
		return this.#cache.delete(key);
	}

	clear(): void {
		this.#cache.clear();
	}

	entries(): [Key, string][] {
		return this.#cache.entries();
	}

	/** The owner ends. */
	end(): void {
		this.#owner.close();
	}

	/** Time passes: a timer of the model's own, so a value can be past its age before a sweep. */
	static tick(this: void, real: Cached): void {
		real.#ticks.timeout(Cached.#nothing, KEEP_MS);
	}

	static #nothing(this: void): void {}

	static #pinned(this: void, _v: string, k: Key): boolean {
		return k === PINNED;
	}
}

const live = (h: Held): boolean => h.until > now();
const find = (s: S, k: Key): Held | undefined => s.held.find((h) => h.k === k);

function tell(s: S): void {
	for (const d of s.due) call_on_evict(d);
	s.due = [];
}

function call_on_evict(d: [Key, string, EvictWhy]): void {
	void call('onEvict', ...d);
}

/** Lets every value past its age go, but `except`'s. */
function sweep(s: S, except?: Key): void {
	const gone = s.held.filter((h) => !live(h) && h.k !== except);
	s.held = s.held.filter((h) => !gone.includes(h));
	for (const h of gone) s.due.push([h.k, h.v, 'age']);
}

function stop(s: S): void {
	if (s.timer !== null) end(s.timer);
	s.timer = null;
}

function set_timer(s: S, at: number): void {
	stop(s);
	if (s.ended) return;
	s.timer_at = at;
	s.timer = spawn(fire(s, Math.max(at - now(), 0)), 'ages');
}

function* fire(s: S, ms: number) {
	yield sleep(ms, 'ages');
	s.timer = null;
	s.timer_at = null;
	s.swept_at = now();
	sweep(s);
	const next = Math.min(...s.held.map((h) => h.until));
	if (next !== Infinity && !s.ended) set_timer(s, Math.max(next, now() + SWEEP_MS));
	tell(s);
}

function let_all_go(s: S, why: EvictWhy): void {
	for (const h of s.held) s.due.push([h.k, h.v, why]);
	s.held = [];
	stop(s);
	s.timer_at = null;
	tell(s);
}

/** "Keeps `value` for `key`: `false` when it was not kept (too heavy, room only pinned values
 *  could make, made before what the key holds, or the cache ended), and then what the key held
 *  stays." */
export function set_value(s: S, key: Key, value: string, stamp: number): boolean {
	if (s.ended) return false;
	const old = find(s, key);
	if (old !== undefined && live(old) && old.stamp > stamp) return false;
	const room = MAX - 1 + (old === undefined ? 0 : 1);
	if (s.held.length > room) {
		sweep(s, key);
		const over = s.held.length - room;
		const may = s.held.filter((h) => h.k !== key && h.k !== PINNED);
		if (over > may.length) {
			tell(s);
			return false;
		}
		const go = may.slice(0, Math.max(over, 0));
		s.held = s.held.filter((h) => !go.includes(h));
		for (const h of go) s.due.push([h.k, h.v, 'size']);
	}
	const until = now() + KEEP_MS;
	if (old !== undefined) s.due.push([key, old.v, 'delete']);
	s.held = [...s.held.filter((h) => h.k !== key), { k: key, v: value, stamp, until }];
	const at = Math.max(until, (s.swept_at ?? -Infinity) + SWEEP_MS);
	if (at < (s.timer_at ?? Infinity)) set_timer(s, at);
	if (s.due.length > 0) tell(s);
	return true;
}

/** "The value for `key`, as a use (it becomes the most recently used)." One past its age goes,
 *  with every other past its age. */
export function get_value(s: S, key: Key): string | undefined {
	const h = find(s, key);
	if (h === undefined) return undefined;
	if (!live(h)) {
		sweep(s);
		tell(s);
		return undefined;
	}
	s.held = [...s.held.filter((x) => x !== h), h];
	return h.v;
}

/** "The value for `key`, without counting as a use." */
export function peek_value(s: S, key: Key): string | undefined {
	const h = find(s, key);
	return h !== undefined && live(h) ? h.v : undefined;
}

/** "`key` holds a value (not past its age)." */
export function has_value(s: S, key: Key): boolean {
	const h = find(s, key);
	return h !== undefined && live(h);
}

/** "Lets `key` go (noticed 'delete'): whether it held a value." */
export function delete_value(s: S, key: Key): boolean {
	const h = find(s, key);
	if (h === undefined) return false;
	s.held = s.held.filter((x) => x !== h);
	s.due.push([h.k, h.v, 'delete']);
	tell(s);
	return true;
}

/** "Lets every value go, oldest first (each noticed 'delete')." */
export function clear_all(s: S): void {
	let_all_go(s, 'delete');
}

/** "The live values, least recently used first (not a use)." */
export function live_entries(s: S): [Key, string][] {
	return s.held.filter(live).map((h): [Key, string] => [h.k, h.v]);
}

/** The owner ends: "every value noticed 'end', and nothing kept after." */
export function end_cache(s: S): void {
	if (s.ended) return;
	s.ended = true;
	let_all_go(s, 'end');
}

/** Time passes by the model's own timer. */
export function* time_passes(): Generator<Stop, void, unknown> {
	yield sleep(KEEP_MS, 'tick');
}

export const INITIAL: S = {
	held: [],
	ended: false,
	timer: null,
	timer_at: null,
	swept_at: null,
	due: []
};

export const OUTSIDE = { onEvict: { returns: [undefined] } };

export const ALWAYS = {
	/** "Bounded": never more than max. */
	bounded: (s: S): boolean => s.held.length <= MAX,
	/** O58: a refused set lets none go for size. */
	refused_lets_none_go_for_size: (s: S, was: S, step: StepInfo): boolean =>
		step.name !== 'set' ||
		step.result !== false ||
		was.held.every((h) => s.held.some((x) => x.k === h.k) || !live(h)),
	/** An ended cache holds nothing and keeps no set. */
	keeps_nothing_once_ended: (s: S): boolean => !s.ended || s.held.length === 0
};

export const EVENTUALLY = {
	/** The age timer sweeps: no value stays past its age. */
	none_past_its_age: (s: S): boolean => s.held.every(live)
};

/** The real cache, its `onEvict` the spec's outside. */
export function make_cached(ctx: CreateContext): Cached {
	return new Cached(ctx.outside('onEvict') as (k: Key, v: string, why: EvictWhy) => void);
}
