/**
 * ORDER IS AN INPUT. A disk lists a directory in whatever order its file system keeps, and a bundler
 * transforms modules in whatever order its graph walk and its workers reach them. Neither may change
 * what the compiler decides. `shuffled()` lists each directory in a seeded order; `permute()` gives
 * the transform order.
 *
 * Every order is keyed by what it orders: `stream(seed, key)` is one stream per (seed, key), and
 * `ranked()` places each item by its own key. So a seed's order of one thing does not move when
 * another thing is ordered first, and dropping an item while shrinking keeps the others in place.
 */
import type { Fs } from '../../../packages/compiler/src/index.ts';

/** A small seeded generator (mulberry32): the same seed, the same orders. */
export function rng(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** murmur3's finalizer: every input bit moves every output bit. */
function fmix32(h: number): number {
	h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
	h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
	return (h ^ (h >>> 16)) >>> 0;
}

/** A well-mixed 32-bit key for (`seed`, `key`): FNV-1a over `key` from a state the seed was mixed
 *  into, then finalized, so no two (seed, key) pairs relate by a fixed bit flip. */
export function key_of(seed: number, key: string): number {
	let h = fmix32((seed + 0x9e3779b9) >>> 0);
	for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193);
	return fmix32((h ^ key.length) >>> 0);
}

/** The stream named `key` of `seed`: the same pair, the same stream, whatever else drew before. */
export function stream(seed: number, key: string): () => number {
	return rng(key_of(seed, key));
}

/** `xs` in the seeded order of `key`, each item placed by its own name (`name_of`): an item's place
 *  does not depend on which other items are there. */
export function ranked<T>(
	xs: readonly T[],
	seed: number,
	key: string,
	name_of: (x: T) => string
): T[] {
	const base = key_of(seed, key);
	const rank = new Map(xs.map((x) => [x, key_of(base, name_of(x))] as const));
	return [...xs].sort((a, b) => {
		const d = rank.get(a)! - rank.get(b)!;
		if (d !== 0) return d;
		const [na, nb] = [name_of(a), name_of(b)];
		return na < nb ? -1 : na > nb ? 1 : 0;
	});
}

/** `xs` in a seeded order (Fisher-Yates). */
export function permute<T>(xs: readonly T[], next: () => number): T[] {
	const out = [...xs];
	for (let i = out.length - 1; i > 0; i--) {
		const j = Math.floor(next() * (i + 1));
		[out[i], out[j]] = [out[j], out[i]];
	}
	return out;
}

/** `files`, each directory listed in its own seeded order, keyed by (`seed`, directory). */
export function shuffled(files: Fs, seed: number): Fs {
	return {
		read: (abs) => files.read(abs),
		stat: (abs) => files.stat(abs),
		list(dir) {
			const l = files.list(dir);
			return l === null ? null : ranked(l, seed, `dir ${dir}`, (e) => e.name);
		}
	};
}
