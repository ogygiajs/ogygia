/**
 * Cache (internal/formal/designs/Cache.tla) and CacheNotices (designs/CacheNotices.tla), both
 * held to promises/CachePromise.tla, on the real `cache()` with `max` 2, each value weighing 1.
 *
 * - `cache`: three keys, the first pinned, values kept 10 ms and set with a stamp of 0 or 1. The
 *   app sets, gets, peeks, deletes, clears and ends the owner; time passes in two ticks of 10 ms,
 *   each due with the values set a tick before it, so the app can act while a value is past its
 *   age and the cache's timer has not swept it yet.
 * - `cache notices`: three keys, no ages. Each notice the cache tells is the app's code: there it
 *   sets, sets again, deletes, clears, ends the owner, throws or does nothing.
 */
import { always, can, eventually, model, notChecked, pick, reaches, state } from 'anumana';
import { cache, type Cache, type EvictWhy, type Held } from '../../src/cache.ts';
import { scope, type Scope } from '../../src/scope.ts';
import { world } from '../../src/world.ts';

type Key = 'k1' | 'k2' | 'k3';
const KEYS = ['k1', 'k2', 'k3'] as const;
const MAX = 2;
const MAX_SETS = 3;

/** What the cache holds inside, least recently used first. */
interface Inside {
	_held: Map<Key, Held<string>>;
	_weight: number;
	_timer_at: number;
	_swept_at: number;
}

function inside(c: Cache<Key, string>): Inside {
	return c as unknown as Inside;
}

/** A value the cache let go, as a notice says it. */
interface Notice {
	k: Key;
	v: string;
	why: EvictWhy;
}

const PINNED: Key = 'k1';
const KEEP_MS = 10;
const TICKS = 2;

/** The real cache, its owner, and what each call let go. */
class CacheWorld {
	readonly #stamps: readonly [number, ...number[]];
	#owner: Scope = scope();
	/** Owns the model's own timer: time passing. */
	#timers: Scope = scope();
	#cache: Cache<Key, string>;
	/** What the call running now let go, in the order the notices said. */
	#gone: Notice[] = [];
	seen = state({
		made: 0,
		ended: false,
		ticks: 0,
		/** The held keys in the order the app used them (a set that kept its value, or a get that
		 *  answered one), least recent first. */
		uses: [] as Key[],
		older_kept: false,
		set_after_end: false,
		size_before_age: false,
		pinned_went: false,
		used_later_went: false,
		/** A set this step made room by letting a value past its age go. */
		swept_for_room: false,
		/** A set this step was refused: its key holds a value made at a newer stamp. */
		older_refused: false,
		/** A set was refused that was not ended, nor made before what its key holds. */
		refused_else: false
	});

	constructor(stamps: readonly [number, ...number[]]) {
		this.#stamps = stamps;
		this.#cache = cache<Key, string>({
			max: MAX,
			keep: KEEP_MS,
			owner: this.#owner,
			world: world(),
			pinned: CacheWorld.#pinned,
			onEvict: this.#evicted.bind(this)
		});
		this.#timers.timeout(this.#ticked.bind(this), KEEP_MS);
	}

	set(): void {
		this.#new_step();
		if (this.seen.made >= MAX_SETS) return;
		const k = pick(...KEYS);
		const stamp = pick(...this.#stamps);
		const now = performance.now();
		// (read before the set: a kept set rewrites the key's record in place)
		const before = inside(this.#cache)._held.get(k);
		const newer = before !== undefined && before.until > now && before.stamp > stamp;
		const uses = [...this.seen.uses];
		const kept = this.#cache.set(k, `v${++this.seen.made}`, { stamp });
		if (kept && newer) this.seen.older_kept = true;
		if (!kept && newer) this.seen.older_refused = true;
		if (!kept && !newer && !this.seen.ended) this.seen.refused_else = true;
		if (this.#gone.some(CacheWorld.#for_age)) this.seen.swept_for_room = true;
		if (kept && this.seen.ended) this.seen.set_after_end = true;
		const for_size = this.#gone.filter(CacheWorld.#for_size);
		if (for_size.length > 0) {
			if (this.#held_keys().some(this.#aged.bind(this, now))) this.seen.size_before_age = true;
			if (for_size.some(CacheWorld.#is_pinned)) this.seen.pinned_went = true;
			const could = this.#held_keys().filter(this.#could_go_for.bind(this, k));
			if (!for_size.every(this.#used_before_all.bind(this, uses, could)))
				this.seen.used_later_went = true;
		}
		if (kept) this.#used(k);
		this.#sync();
	}

	get(): void {
		this.#new_step();
		const k = this.#pick_held();
		if (k === null) return;
		if (this.#cache.get(k) !== undefined) this.#used(k);
		this.#sync();
	}

	peek(): void {
		this.#new_step();
		const k = this.#pick_held();
		if (k === null) return;
		this.#cache.peek(k);
	}

	delete(): void {
		this.#new_step();
		const k = this.#pick_held();
		if (k === null) return;
		this.#cache.delete(k);
		this.#sync();
	}

	clear(): void {
		this.#new_step();
		if (this.#held_keys().length === 0) return;
		this.#cache.clear();
		this.#sync();
	}

	end(): void {
		this.#new_step();
		if (this.seen.ended) return;
		this.seen.ended = true;
		this.#owner.close();
		this.#sync();
	}

	/** What the cache holds, least recently used first, and when each value goes. */
	view(): { held: [Key, string, number, number][]; timer_at: number; swept_at: number } {
		const c = inside(this.#cache);
		return {
			held: [...c._held].map(CacheWorld.#entry),
			timer_at: c._timer_at,
			swept_at: c._swept_at
		};
	}

	bounded(): boolean {
		return this.#cache.size <= MAX && inside(this.#cache)._weight <= MAX;
	}

	keeps_nothing_once_ended(): boolean {
		return !this.seen.ended || (this.#cache.size === 0 && !this.seen.set_after_end);
	}

	expired_first(): boolean {
		return !this.seen.size_before_age;
	}

	least_recent_first(): boolean {
		return !this.seen.used_later_went;
	}

	pinned_stays(): boolean {
		return !this.seen.pinned_went;
	}

	kept_unless_older(): boolean {
		return !this.seen.refused_else;
	}

	never_older(): boolean {
		return !this.seen.older_kept;
	}

	none_past_its_age(): boolean {
		return !this.#held_keys().some(this.#aged.bind(this, performance.now()));
	}

	room_from_aged(): boolean {
		return this.seen.swept_for_room;
	}

	older_set_refused(): boolean {
		return this.seen.older_refused;
	}

	/** The witness says what happened in this step only: kept, it would split every later state in two. */
	#new_step(): void {
		this.#sync();
		this.#gone = [];
		this.seen.swept_for_room = false;
		this.seen.older_refused = false;
	}

	#ticked(): void {
		this.#new_step();
		if (++this.seen.ticks < TICKS) this.#timers.timeout(this.#ticked.bind(this), KEEP_MS);
	}

	#evicted(k: Key, v: string, why: EvictWhy): void {
		this.#gone.push({ k, v, why });
	}

	#held_keys(): Key[] {
		return [...inside(this.#cache)._held.keys()];
	}

	#pick_held(): Key | null {
		const held = this.#held_keys();
		return held.length === 0 ? null : pick(...(held as [Key, ...Key[]]));
	}

	#aged(now: number, k: Key): boolean {
		const h = inside(this.#cache)._held.get(k);
		return h !== undefined && h.until <= now;
	}

	/** A value the set of `k` may let go for size: another key's, not pinned. */
	#could_go_for(k: Key, j: Key): boolean {
		return j !== k && j !== PINNED;
	}

	/** A value let go for size was used before every value it could have gone in place of. */
	#used_before_all(uses: readonly Key[], could: readonly Key[], gone: Notice): boolean {
		return could.every(CacheWorld.#used_after.bind(undefined, uses, uses.indexOf(gone.k)));
	}

	#used(k: Key): void {
		this.seen.uses = [...this.seen.uses.filter(CacheWorld.#other.bind(undefined, k)), k];
	}

	/** Uses of keys that hold nothing say nothing: forgotten, they split no state. */
	#sync(): void {
		const held = new Set(this.#held_keys());
		this.seen.uses = this.seen.uses.filter(held.has.bind(held));
	}

	static #pinned(this: void, _value: string, k: Key): boolean {
		return k === PINNED;
	}

	static #for_size(this: void, n: Notice): boolean {
		return n.why === 'size';
	}

	static #for_age(this: void, n: Notice): boolean {
		return n.why === 'age';
	}

	static #is_pinned(this: void, n: Notice): boolean {
		return n.k === PINNED;
	}

	static #used_after(this: void, uses: readonly Key[], rank: number, j: Key): boolean {
		return uses.indexOf(j) > rank;
	}

	static #other(this: void, k: Key, j: Key): boolean {
		return j !== k;
	}

	static #entry(this: void, [k, h]: [Key, Held<string>]): [Key, string, number, number] {
		return [k, h.value, h.until, h.stamp];
	}
}

/** The rules every cache model is held to. */
function cache_rules(w: CacheWorld): void {
	state(w.view.bind(w), 'cache');
	can('a value is set', w.set.bind(w));
	always(`it never holds more than ${MAX}`, w.bounded.bind(w));
	always(
		'an ended cache holds nothing, and keeps no value set',
		w.keeps_nothing_once_ended.bind(w)
	);
	always('a set made before what its key holds does not replace it', w.never_older.bind(w));
	always(
		'a set is kept unless the cache ended or its key holds a value made later',
		w.kept_unless_older.bind(w)
	);
	eventually('every value past its age goes', w.none_past_its_age.bind(w));
}

function ages(): void {
	const w = new CacheWorld([0]);
	cache_rules(w);
	can('a value is got', w.get.bind(w));
	can('a value is peeked at', w.peek.bind(w));
	can('a value is deleted', w.delete.bind(w));
	can('the cache is cleared', w.clear.bind(w));
	can('the owner ends', w.end.bind(w));
	always(
		'a set past max lets the values past their age go before any for size',
		w.expired_first.bind(w)
	);
	always(
		'a value let go for size was used before every value it could have gone in place of',
		w.least_recent_first.bind(w)
	);
	always('a pinned value never goes for size', w.pinned_stays.bind(w));
	reaches('a set past max makes room from a value past its age', w.room_from_aged.bind(w));
	notChecked(
		'weights above 1, keep made from the value, a set with its own keep',
		'a stamp other than 0: the model of stamps has them',
		'the order of the notices, and the app’s code in them (cache notices)'
	);
}

function stamps(): void {
	const w = new CacheWorld([0, 1]);
	cache_rules(w);
	reaches('a set made before what its key holds is refused', w.older_set_refused.bind(w));
	notChecked(
		'gets, peeks, deletes, clears and the owner’s end: the model of ages has them',
		'the world’s own stamps (a set without one), and a stamp above 1'
	);
}

/** The real cache, whose notices are the app's code, and every value that went and was heard. */
class NoticesWorld {
	#owner: Scope = scope();
	#cache: Cache<Key, string>;
	seen = state({
		made: 0,
		ended: false,
		/** Every value let go, in the order the cache owes its notices. */
		went: [] as string[],
		heard: [] as string[],
		threw: 0,
		said: 0,
		printed_else: false,
		heard_held: false,
		call_threw: false,
		/** A notice made a call that let a value go. */
		nested: false
	});

	constructor() {
		console.error = this.#printed.bind(this);
		console.warn = this.#printed.bind(this);
		this.#cache = cache<Key, string>({
			max: MAX,
			owner: this.#owner,
			onEvict: this.#heard.bind(this)
		});
	}

	app(): void {
		this.seen.nested = false;
		this.#act(this.#acts(false));
	}

	view(): [Key, string][] {
		return [...inside(this.#cache)._held].map(NoticesWorld.#entry);
	}

	heard_in_order(): boolean {
		const heard = this.seen.heard;
		return (
			heard.every(NoticesWorld.#same_at.bind(undefined, this.seen.went)) && !this.seen.heard_held
		);
	}

	all_heard(): boolean {
		return this.seen.heard.length === this.seen.went.length && !this.seen.call_threw;
	}

	said_once(): boolean {
		return this.seen.said === this.seen.threw && !this.seen.printed_else;
	}

	nested_heard(): boolean {
		return this.seen.nested;
	}

	/** The calls the app may make (inside a notice, also throwing or doing nothing). */
	#acts(inside_notice: boolean): string[] {
		const held = this.#held_keys();
		const acts = inside_notice ? ['nothing', 'throw'] : [];
		if (!this.seen.ended && this.seen.made < MAX_SETS) for (const k of KEYS) acts.push(`set ${k}`);
		for (const k of held) acts.push(`again ${k}`, `delete ${k}`);
		if (held.length > 0) acts.push('clear');
		if (!this.seen.ended) acts.push('end');
		return acts;
	}

	#act(acts: readonly string[]): void {
		if (acts.length === 0) return;
		const act = pick(...(acts as [string, ...string[]]));
		if (act === 'nothing') return;
		if (act === 'throw') {
			this.seen.threw++;
			throw new Error('model: a notice throws');
		}
		const [what, k] = act.split(' ') as [string, Key];
		const before = this.view();
		const went = this.seen.went.length;
		try {
			this.#call(what, k, before);
		} catch {
			this.seen.call_threw = true;
		}
		if (this.seen.went.length > went && this.seen.heard.length < this.seen.went.length)
			this.seen.nested = true;
	}

	/** Makes the call, and first owes the notices of what the docs say it lets go, behind those due. */
	#call(what: string, k: Key, before: [Key, string][]): void {
		const old = before.find(NoticesWorld.#of_key.bind(undefined, k));
		if (what === 'set') {
			const others = before.filter(NoticesWorld.#other_key.bind(undefined, k));
			const go = others.slice(0, Math.max(0, others.length + 1 - MAX));
			this.seen.went.push(...go.map(NoticesWorld.#notice.bind(undefined, 'size')));
			if (old !== undefined) this.seen.went.push(NoticesWorld.#notice('delete', old));
			this.#cache.set(k, `v${++this.seen.made}`);
		} else if (what === 'again') this.#cache.set(k, old![1]);
		else if (what === 'delete') {
			this.seen.went.push(NoticesWorld.#notice('delete', old!));
			this.#cache.delete(k);
		} else if (what === 'clear') {
			this.seen.went.push(...before.map(NoticesWorld.#notice.bind(undefined, 'delete')));
			this.#cache.clear();
		} else {
			this.seen.went.push(...before.map(NoticesWorld.#notice.bind(undefined, 'end')));
			this.seen.ended = true;
			this.#owner.close();
		}
	}

	#heard(k: Key, v: string, why: EvictWhy): void {
		this.seen.heard.push(`${v} ${why}`);
		if (inside(this.#cache)._held.get(k)?.value === v) this.seen.heard_held = true;
		this.#act(this.#acts(true));
	}

	#held_keys(): Key[] {
		return [...inside(this.#cache)._held.keys()];
	}

	#printed(...args: unknown[]): void {
		if (String(args[0]).includes('machine_evict_failed')) this.seen.said++;
		else this.seen.printed_else = true;
	}

	static #notice(this: void, why: EvictWhy, [, v]: [Key, string]): string {
		return `${v} ${why}`;
	}

	static #of_key(this: void, k: Key, [j]: [Key, string]): boolean {
		return j === k;
	}

	static #other_key(this: void, k: Key, [j]: [Key, string]): boolean {
		return j !== k;
	}

	static #same_at(this: void, went: readonly string[], n: string, i: number): boolean {
		return went[i] === n;
	}

	static #entry(this: void, [k, h]: [Key, Held<string>]): [Key, string] {
		return [k, h.value];
	}
}

function notices(): void {
	const w = new NoticesWorld();
	state(w.view.bind(w), 'held');
	can('the app calls the cache', w.app.bind(w));
	always(
		'notices are heard oldest first, each once a value left, those of a notice’s own call after those due',
		w.heard_in_order.bind(w)
	);
	always('every notice due is heard before the call returns', w.all_heard.bind(w));
	always('a notice that throws is reported once, and nothing else is printed', w.said_once.bind(w));
	reaches('a notice’s own call lets a value go behind those due', w.nested_heard.bind(w));
	notChecked(
		'ages, pins, stamps and weights (cache)',
		`more than ${MAX_SETS} values set, three keys, or max above ${MAX}`
	);
}

model('cache', { steps: 7 }, ages);
model('cache: stamps', { steps: 6 }, stamps);
model('cache notices', { steps: 6 }, notices);
