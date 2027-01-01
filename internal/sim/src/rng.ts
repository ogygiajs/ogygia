/**
 * The one source of chance in a run. Every choice the simulator makes (a delay, a drop, which ready
 * task runs next, a buggify point firing, the workload's next action) is drawn here, from the run's
 * seed, so a seed replays the run.
 *
 * Streams are forked by name (`rng.fork('net')`): each consumer draws from its own stream, so adding
 * a draw in one place does not move every choice after it in another. That keeps a shrunk run close
 * to the original, and an old seed meaningful after the simulator grows.
 *
 * A fork is keyed by its path of names, not by its parent's draws: each stream carries a 64-bit key,
 * and a child's key is SplitMix64's mix of the parent's key and the name's 64-bit hash (the split of
 * Steele, Lea & Flood, OOPSLA 2014, keyed by name). So `fork(a).fork(b)` is not `fork(b).fork(a)`,
 * `fork(a).fork(a)` is not the parent, and two seeds do not share a stream by their names cancelling.
 */

const MASK64 = (1n << 64n) - 1n;
const GOLDEN64 = 0x9e3779b97f4a7c15n;

/** splitmix32: spreads a 32-bit seed into well-mixed state words. */
function splitmix32(a: number): () => number {
	return () => {
		a = (a + 0x9e3779b9) | 0;
		let t = a ^ (a >>> 16);
		t = Math.imul(t, 0x21f0aaad);
		t ^= t >>> 15;
		t = Math.imul(t, 0x735a2d97);
		return (t ^ (t >>> 15)) >>> 0;
	};
}

/** SplitMix64's output for state `x`: a bijection of 64-bit words that spreads every input bit. */
function splitmix64(x: bigint): bigint {
	let z = (x + GOLDEN64) & MASK64;
	z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK64;
	z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & MASK64;
	return z ^ (z >> 31n);
}

/** FNV-1a of a name, for a code's short hash. */
export function hash(s: string): number {
	let h = 0x811c9dc5;
	for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
	return h >>> 0;
}

/** FNV-1a, 64 bits, of a name: a fork's name as a key. */
function hash64(s: string): bigint {
	let h = 0xcbf29ce484222325n;
	for (let i = 0; i < s.length; i++) h = ((h ^ BigInt(s.charCodeAt(i))) * 0x100000001b3n) & MASK64;
	return h;
}

export interface Rng {
	/** A float in [0, 1). */
	float(): number;
	/** An integer in [0, n). */
	int(n: number): number;
	/** An integer in [lo, hi]. */
	between(lo: number, hi: number): number;
	/** True with probability `p`. */
	chance(p: number): boolean;
	/** One of `items`. */
	pick<T>(items: readonly T[]): T;
	/** One of `items`, by weight. */
	weighted<T>(items: ReadonlyArray<readonly [T, number]>): T;
	/** A new stream, named: the same names forked in the same order from the same seed is the same stream. */
	fork(name: string): Rng;
}

/** A stream from `seed` (sfc32, 2^128 period, fast, and the same on every platform). */
export function rng(seed: number): Rng {
	const mix = splitmix32(seed >>> 0);
	return stream([mix(), mix(), mix(), mix()], splitmix64(BigInt(seed >>> 0)));
}

/** An sfc32 stream from its four state words, forking by `key`. */
function stream(state: readonly [number, number, number, number], key: bigint): Rng {
	let [a, b, c, d] = state;
	const next = (): number => {
		const t = (((a + b) | 0) + d) | 0;
		d = (d + 1) | 0;
		a = b ^ (b >>> 9);
		b = (c + (c << 3)) | 0;
		c = (c << 21) | (c >>> 11);
		c = (c + t) | 0;
		return t >>> 0;
	};
	const self: Rng = {
		float: () => next() / 4294967296,
		int: (n) => (n <= 0 ? 0 : Math.floor(self.float() * n)),
		between: (lo, hi) => lo + self.int(hi - lo + 1),
		chance: (p) => p > 0 && self.float() < p,
		pick: (items) => items[self.int(items.length)],
		weighted: (items) => {
			let total = 0;
			for (const [, w] of items) total += w;
			let x = self.float() * total;
			for (const [item, w] of items) if ((x -= w) < 0) return item;
			return items[items.length - 1][0];
		},
		fork: (name) => {
			const child = splitmix64(key ^ splitmix64(hash64(name)));
			const more = splitmix64(child);
			return stream(
				[
					Number(child & 0xffffffffn),
					Number(child >> 32n),
					Number(more & 0xffffffffn),
					Number(more >> 32n)
				],
				child
			);
		}
	};
	return self;
}
