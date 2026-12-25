import { describe, expect, test } from 'vitest';
import {
	decidePure,
	decidePureSource,
	fmix32,
	fnv1a32,
	readEntry,
	readEntrySource,
	type FlagProgram
} from '../src/pure.ts';
import { bucket, floor, type Decl } from '../src/model.ts';
import { pct } from '../src/pure-core.ts';
import { encode } from '../src/stored.ts';

/** A seeded generator (mulberry32), so every run walks the same inputs. */
function seeded(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function program(r: () => number, i: number): FlagProgram {
	const n = 2 + Math.floor(r() * 3);
	const variants = Array.from({ length: n }, (_, k) => `v${k}`);
	const raw = variants.map(() => Math.floor(r() * 100));
	const sum = raw.reduce((a, b) => a + b, 0) || 1;
	const weights = raw.map((w) => Math.floor((w * 10000) / sum));
	weights[0]! += 10000 - weights.reduce((a, b) => a + b, 0);
	const split = r() < 0.3 ? { rollout: Math.round(r() * 10000) / 100 } : { weights };
	return {
		kind: 'flags',
		v: 1,
		name: `flag-${i}`,
		variants: 'rollout' in split ? ['off', 'on'] : variants,
		split,
		revision: Math.floor(r() * 3),
		...(r() < 0.5 ? { traffic: Math.round(r() * 10000) / 100 } : {}),
		...(r() < 0.3 ? { schedule: { start: 1000, end: 5000 } } : {}),
		...(r() < 0.3 ? { holdouts: [{ salt: '\0hmain~0:', pct: Math.round(r() * 2000) / 100 }] } : {}),
		...(r() < 0.3 ? { lane: { salt: '\0lhome~0:', lanes: 100, from: 10, to: 60 } } : {}),
		sticky: r() < 0.5
	};
}

// oxlint-disable-next-line typescript/no-implied-eval -- the shipped source text is what the edge evaluates; the test evaluates it the same way
const SOURCE_DECIDE = new Function(
	`${decidePureSource}; return decidePure;`
)() as typeof decidePure;
// oxlint-disable-next-line typescript/no-implied-eval -- as above
const SOURCE_READ = new Function(`${readEntrySource}; return readEntry;`)() as typeof readEntry;

describe('@ogygia/flags/pure', () => {
	test('the source forms decide exactly as the functions on generated programs, keys and instants', () => {
		const r = seeded(7);
		for (let i = 0; i < 400; i++) {
			const p = program(r, i);
			for (let k = 0; k < 25; k++) {
				const key = k === 0 ? '' : `vid-${Math.floor(r() * 1e9).toString(36)}`;
				const now = [0, 1000, 3000, 5000, 9000][k % 5]!;
				expect(SOURCE_DECIDE(p, key, now)).toBe(decidePure(p, key, now));
			}
		}
	});

	test('the source form of readEntry reads exactly as the function', () => {
		const cookie = encode(
			[
				{ name: 'cms:a1', variant: 'v2', revision: 3, week: 2900 },
				{ name: 'hero', variant: 'bold', revision: 0, week: 2901 }
			],
			'secret'
		);
		for (const [name, rev] of [
			['cms:a1', 3],
			['cms:a1', 2],
			['hero', 0],
			['nope', 0]
		] as const)
			expect(SOURCE_READ(cookie, name, rev, 0)).toBe(readEntry(cookie, name, rev, 0));
		expect(readEntry(cookie, 'cms:a1', 3, 0)).toBe('v2');
		expect(readEntry(cookie, 'cms:a1', 2, 0)).toBeUndefined();
		expect(readEntry(undefined, 'hero', 0, 0)).toBeUndefined();
	});

	test('origin’s floor and decidePure agree on every pure program', () => {
		const r = seeded(11);
		for (let i = 0; i < 200; i++) {
			const p = program(r, i);
			const d: Decl = {
				instance: 'main',
				name: p.name,
				kind: 'variant',
				variants: p.variants,
				shape:
					'rollout' in p.split
						? { t: 'rollout', at: Math.round(p.split.rollout * 100) }
						: { t: 'weights', w: p.split.weights },
				revision: p.revision,
				sticky: p.sticky,
				identity: 'browser',
				held_scope: true,
				pure: true,
				keep: 'hash',
				program: p
			};
			for (let k = 0; k < 20; k++) {
				const key = `k${Math.floor(r() * 1e9)}`;
				expect(floor(d, { key, now: 3000 }, null).variant).toBe(decidePure(p, key, 3000));
			}
		}
	});

	test('raising traffic adds visitors without moving anyone already in, and those in spread over every arm', () => {
		const at = (traffic: number): Decl => ({
			instance: 'main',
			name: 'hero',
			kind: 'variant',
			variants: ['control', 'a', 'b'],
			shape: { t: 'weights', w: [3400, 3300, 3300] },
			revision: 0,
			sticky: false,
			identity: 'browser',
			held_scope: true,
			pure: true,
			keep: 'none',
			traffic
		});
		const [low, high] = [at(20), at(60)];
		let joined = 0;
		const arms = new Set<string>();
		for (let i = 0; i < 5000; i++) {
			const key = `k${i}`;
			const before = floor(low, { key, now: 0 }, null);
			const after = floor(high, { key, now: 0 }, null);
			if (before.by === 'traffic') {
				if (after.by !== 'traffic') joined++;
				continue;
			}
			arms.add(before.variant);
			expect(after, key).toEqual(before);
		}
		expect(joined).toBeGreaterThan(0);
		expect([...arms].sort()).toEqual(['a', 'b', 'control']);
	});

	test('an empty key reads control, outside the schedule too', () => {
		const p: FlagProgram = {
			kind: 'flags',
			v: 1,
			name: 'x',
			variants: ['a', 'b'],
			split: { weights: [0, 10000] },
			revision: 0,
			sticky: true
		};
		expect(decidePure(p, '', 0)).toBe('a');
		expect(decidePure(p, 'k', 0)).toBe('b');
	});

	test('fnv1a32 hashes UTF-8 bytes and fmix32 spreads it', () => {
		expect(fnv1a32('')).toBe(0x811c9dc5);
		expect(fnv1a32('a')).toBe(0xe40c292c);
		expect(fnv1a32('é')).toBe(fnv1a32('\u00e9'));
		expect(fmix32(0)).toBe(0);
	});
});

/** The chi-square statistic of a 2×2 table. */
function chi2_2x2(t: number[][]): number {
	const n = t[0]![0]! + t[0]![1]! + t[1]![0]! + t[1]![1]!;
	let x = 0;
	for (let i = 0; i < 2; i++)
		for (let j = 0; j < 2; j++) {
			const row = t[i]![0]! + t[i]![1]!;
			const col = t[0]![j]! + t[1]![j]!;
			const e = (row * col) / n;
			x += (t[i]![j]! - e) ** 2 / e;
		}
	return x;
}

/** The 1% critical value of chi-square with one degree of freedom. */
const CRITICAL_1PCT = 6.63;

/** Two ways to cut a flag's 10000 buckets into two arms: the low and high half, and the even and
 *  odd buckets. Independent buckets make every cut of one flag independent of every cut of another. */
const CUTS: readonly ((p: number) => 0 | 1)[] = [
	(p) => (p < 5000 ? 0 : 1),
	(p) => (p % 2 === 0 ? 0 : 1)
];

/** The largest chi-square over the 2×2 tables of two flags' arms, one table per cut. */
function independence(hash: (s: string) => number): number {
	let worst = 0;
	for (const cut of CUTS) {
		const t = [
			[0, 0],
			[0, 0]
		];
		for (let i = 0; i < 100_000; i++) {
			const key = `v${i}`;
			t[cut(hash(`a~0:${key}`))]![cut(hash(`b~0:${key}`))]!++;
		}
		worst = Math.max(worst, chi2_2x2(t));
	}
	return worst;
}

describe('two flags split the same visitors independently (§5.4)', () => {
	test('the chi-square over the 2×2 table of two flags’ arms is under the 1% critical value', () => {
		expect(independence(pct)).toBeLessThan(CRITICAL_1PCT);
	});

	test('the planted bug raw_fnv_pct (no fmix32) is caught by the same check', () => {
		// raw_fnv_pct: FNV-1a without the finalizer, whose low bits are not independent (#76)
		const raw_fnv_pct = (s: string) => fnv1a32(s) % 10000;
		expect(independence(raw_fnv_pct)).toBeGreaterThan(CRITICAL_1PCT);
	});
});

describe('a ramp-up moves visitors only into the ramped variant (§5.4, #106)', () => {
	const variants = ['control', 'a', 'b'];
	const moved = (pick: (w: readonly number[], at: number) => string) => {
		const before = [6000, 2000, 2000];
		const after = [5000, 2000, 3000];
		const bad: string[] = [];
		for (let at = 0; at < 10000; at++) {
			const x = pick(before, at);
			const y = pick(after, at);
			if (x !== y && !(x === 'control' && y === 'b')) bad.push(`${at}: ${x} → ${y}`);
		}
		return bad;
	};

	test('raising the last-declared treatment moves only control visitors into it', () => {
		expect(moved((w, at) => bucket(variants, w, at))).toEqual([]);
	});

	test('the planted bug bucket_from_bottom (every arm stacked from 0) is caught by the same check', () => {
		const bucket_from_bottom = (w: readonly number[], at: number) => {
			let top = 0;
			for (let i = 0; i < w.length; i++) {
				top += w[i]!;
				if (at < top) return variants[i]!;
			}
			return variants[0]!;
		};
		expect(moved(bucket_from_bottom).length).toBeGreaterThan(0);
	});
});
