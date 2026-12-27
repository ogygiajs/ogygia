/**
 * World (internal/formal/designs/World.tla, promises/WorldPromise.tla) on the real
 * `world.keyed()`: every order of whole and keyed bumps of four keys, and after each, `fresh(s,
 * keys)` for every stamp and every set of keys, and `fresh(s)`, judged against the moves made. As
 * in the rig, the design remembers two keys and the code `KEYS_KEPT`: each key of the model is
 * `KEYS_KEPT / 2` real keys, bumped together; a read asks about the first of each, which moves
 * with the rest.
 */
import { always, can, model, notChecked, pick, reaches, state } from 'anumana';
import { KEYS_KEPT, world, type World } from '../../src/world.ts';

const KEYS = [1, 2, 3, 4] as const;
const KEPT = 2;
const MAX_MOVES = 3;
/** Every set of keys, each a list in key order. */
const SETS: readonly (readonly number[])[] = KEYS.reduce<number[][]>(with_key, [[]]);
const SET_INDEXES = SETS.map(index_of) as [number, ...number[]];

function with_key(sets: number[][], k: number): number[][] {
	return [...sets, ...sets.map(append.bind(null, k))];
}

function append(k: number, set: readonly number[]): number[] {
	return [...set, k];
}

function index_of(_: unknown, i: number): number {
	return i;
}

/** The real keys a model key stands for. */
function group(k: number): number[] {
	const out: number[] = [];
	for (let i = 0; i < KEYS_KEPT / KEPT; i++) out.push(k * KEYS_KEPT + i);
	return out;
}

function real_keys(set: readonly number[]): number[] {
	return set.flatMap(group);
}

function first_key(k: number): number {
	return k * KEYS_KEPT;
}

interface Move {
	all: boolean;
	keys: number[];
	at: number;
}

/** The real keyed world, the moves made, and what every read answers. */
class KeyedWorld {
	#world: World<number> = world.keyed<number>();
	#probes = SETS.map(KeyedWorld.#probe);
	/** Per set, the real keys a bump of it moves. */
	#real_sets: readonly number[][] = SETS.map(real_keys);
	seen = state({
		at: 0,
		hist: [] as Move[],
		/** The number of moves made when the world first showed each stamp. */
		first: { 0: 0 } as Record<number, number>,
		/** Per stamp, the sets of keys (by index in SETS) `fresh(stamp, keys)` is true of. */
		ans: {} as Record<number, number[]>,
		/** The stamps `fresh(stamp)` is true of. */
		whole: [] as number[],
		backward: false,
		empty_moved: false,
		/** One keyed bump folded the moves of two different keys into the floor. */
		folded_two: false
	});

	constructor() {
		this.#read();
	}

	bump_all(): void {
		this.#bump(-1);
	}

	bump_keys(): void {
		this.#bump(pick(...SET_INDEXES));
	}

	only_forward(): boolean {
		return !this.seen.backward;
	}

	empty_moves_nothing(): boolean {
		return !this.seen.empty_moved;
	}

	never_kept_when_not(): boolean {
		return this.#every_read(this.#not_kept_when_moved.bind(this));
	}

	only_what_read_keys(): boolean {
		return this.#every_read(this.#fresh_unless_moved.bind(this, this.#floor()));
	}

	floor_puts_out(): boolean {
		return this.#every_read(KeyedWorld.#out_below.bind(undefined, this.#floor()));
	}

	future_never_fresh(): boolean {
		return Object.entries(this.seen.ans).every(this.#not_fresh_if_future.bind(this));
	}

	anything_moved(): boolean {
		return this.#shown().every(this.#whole_fresh_iff_still.bind(this));
	}

	two_keys_folded(): boolean {
		return this.seen.folded_two;
	}

	#bump(set: number): void {
		const moved = set < 0 || SETS[set]!.length > 0;
		if (moved && this.seen.hist.length >= MAX_MOVES) return;
		const before = this.#answers();
		const floor_before = this.#floor();
		const hist_before = [...this.seen.hist];
		const was = this.#world.stamp();
		if (set < 0) this.#world.bump();
		else this.#world.bump(this.#real_sets[set]!);
		const now = this.#world.stamp();
		if (now < was || (moved && now === was)) this.seen.backward = true;
		if (moved)
			this.seen.hist.push({ all: set < 0, keys: [...(set < 0 ? KEYS : SETS[set]!)], at: now });
		this.#read();
		if (!moved && this.#answers() !== before) this.seen.empty_moved = true;
		if (set >= 0 && KeyedWorld.#folded(hist_before, floor_before, this.#floor()) >= 2)
			this.seen.folded_two = true;
	}

	#read(): void {
		this.seen.at = this.#world.stamp();
		this.seen.ans = {};
		this.seen.whole = [];
		for (let s = 0; s <= MAX_MOVES + 1; s++) {
			this.seen.ans[s] = SET_INDEXES.filter(this.#is_fresh.bind(this, s));
			if (this.#world.fresh(s)) this.seen.whole.push(s);
		}
		this.seen.first[this.seen.at] ??= this.seen.hist.length;
	}

	#is_fresh(s: number, set: number): boolean {
		return this.#world.fresh(s, this.#probes[set]!);
	}

	#answers(): string {
		return JSON.stringify([this.seen.at, this.seen.ans, this.seen.whole]);
	}

	#shown(): number[] {
		return Object.keys(this.seen.first).map(Number);
	}

	#moved_since(at: number, keys: readonly number[]): boolean {
		const first = this.seen.first[at]!;
		return this.seen.hist.some(KeyedWorld.#moved_after.bind(undefined, first, keys));
	}

	/** The floor the docs promise: the newest move no longer among the newest `KEPT` keys, or the last whole move. */
	#floor(): number {
		const hist = this.seen.hist;
		const last_whole = hist.findLastIndex(KeyedWorld.#is_whole);
		let floor = last_whole === -1 ? 0 : hist[last_whole]!.at;
		const last = KEYS.map(KeyedWorld.#last_move.bind(undefined, hist, last_whole));
		for (let t = 0; t <= MAX_MOVES + 1; t++)
			if (last.filter(KeyedWorld.#at_least.bind(undefined, t)).length > KEPT)
				floor = Math.max(floor, t);
		return floor;
	}

	#every_read(ok: (at: number, keys: readonly number[], fresh: boolean) => boolean): boolean {
		for (const at of this.#shown())
			for (let i = 0; i < SETS.length; i++)
				if (!ok(at, SETS[i]!, this.seen.ans[at]!.includes(i))) return false;
		return true;
	}

	#not_kept_when_moved(at: number, keys: readonly number[], fresh: boolean): boolean {
		return !fresh || !this.#moved_since(at, keys);
	}

	#fresh_unless_moved(floor: number, at: number, keys: readonly number[], fresh: boolean): boolean {
		return fresh || at < floor || this.#moved_since(at, keys);
	}

	#not_fresh_if_future([at, sets]: [string, number[]]): boolean {
		const s = Number(at);
		return s <= this.seen.at || (sets.length === 0 && !this.seen.whole.includes(s));
	}

	#whole_fresh_iff_still(at: number): boolean {
		const moved = this.seen.hist.length > this.seen.first[at]!;
		return this.seen.whole.includes(at) === !moved;
	}

	static #probe(this: void, set: readonly number[]): number[] {
		return set.map(first_key);
	}

	static #out_below(
		this: void,
		floor: number,
		at: number,
		_: readonly number[],
		fresh: boolean
	): boolean {
		return !fresh || at >= floor;
	}

	static #is_whole(this: void, m: Move): boolean {
		return m.all;
	}

	static #moved_after(
		this: void,
		first: number,
		keys: readonly number[],
		m: Move,
		i: number
	): boolean {
		return i + 1 > first && (m.all || KeyedWorld.#overlaps(m.keys, keys));
	}

	static #last_move(this: void, hist: readonly Move[], after: number, k: number): number {
		for (let i = hist.length - 1; i > after; i--) if (hist[i]!.keys.includes(k)) return hist[i]!.at;
		return 0;
	}

	static #overlaps(this: void, a: readonly number[], b: readonly number[]): boolean {
		for (const k of a) if (b.includes(k)) return true;
		return false;
	}

	/** How many keys last moved after `from` and no later than `to`: the moves a floor raised from `from` to `to` folds. */
	static #folded(this: void, hist: readonly Move[], from: number, to: number): number {
		const last_whole = hist.findLastIndex(KeyedWorld.#is_whole);
		let n = 0;
		for (const k of KEYS) {
			const last = KeyedWorld.#last_move(hist, last_whole, k);
			if (last > from && last <= to) n++;
		}
		return n;
	}

	static #at_least(this: void, t: number, x: number): boolean {
		return x >= t;
	}
}

function setup(): void {
	const w = new KeyedWorld();
	can('the whole world moves', w.bump_all.bind(w));
	can('some keys move', w.bump_keys.bind(w));
	always('a stamp only moves forward, and a move moves it on', w.only_forward.bind(w));
	always('bump([]) changes nothing', w.empty_moves_nothing.bind(w));
	always(
		'a read is never fresh when one of its keys, or the whole world, moved since',
		w.never_kept_when_not.bind(w)
	);
	always(
		'a read none of whose keys moved, from no earlier than the floor, is fresh',
		w.only_what_read_keys.bind(w)
	);
	always('a stamp from before the floor is fresh about nothing', w.floor_puts_out.bind(w));
	always('a stamp from the future is never fresh', w.future_never_fresh.bind(w));
	always('fresh(stamp) is true exactly when nothing moved since', w.anything_moved.bind(w));
	reaches('two keys fold into the floor in one bump', w.two_keys_folded.bind(w));
	notChecked(
		'a world() made without keys: the keyed world asked with no keys stands for it',
		'watchers (watch_world), which flights uses',
		'keys handed as anything but an array',
		`more than ${KEYS.length} keys, or ${MAX_MOVES} steps: bump([]) is checked at every step but after the third move`
	);
}

model('world', { steps: MAX_MOVES }, setup);
