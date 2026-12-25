// The per-read work of flags with no adapter call: the pure decision of a crowd of visitors, the
// bucket of a many-armed split, and the og-a cookie parsed and verified as it grows.
import { bench } from '@bench/heisenbench/bench';
import { bucket } from '../src/model.ts';
import { decidePure, type FlagProgram } from '../src/pure.ts';
import { decode, encode, type Entry } from '../src/stored.ts';

const PROGRAMS: readonly FlagProgram[] = [
	{
		kind: 'flags',
		v: 1,
		name: 'checkout',
		variants: ['off', 'on'],
		split: { weights: [7500, 2500] },
		revision: 0,
		sticky: true
	},
	{
		kind: 'flags',
		v: 1,
		name: 'hero',
		variants: ['control', 'video', 'quiz'],
		split: { weights: [5000, 2500, 2500] },
		revision: 3,
		sticky: true
	},
	{
		kind: 'flags',
		v: 1,
		name: 'promo',
		variants: ['none', 'sale'],
		split: { weights: [0, 10000] },
		revision: 1,
		sticky: false,
		schedule: { start: 1000, end: 9_000_000 }
	}
];

bench(
	'flags: three pure flags decided for 500 visitors',
	({ keys }) => {
		let n = 0;
		for (const k of keys) for (const p of PROGRAMS) n += decidePure(p, k, 5000).length;
		return n;
	},
	{
		setup: () => ({ keys: Array.from({ length: 500 }, (_, i) => `v-${i}`) }),
		scale: (_ctx, k) => ({ keys: Array.from({ length: 500 * k }, (_, i) => `v-${i}`) })
	}
);

/** A split of `arms` arms, equal weights summing to 10000. */
function arms_of(arms: number): { variants: string[]; w: number[] } {
	const variants = Array.from({ length: arms }, (_, i) => `arm-${i}`);
	const w = variants.map(() => Math.floor(10000 / arms));
	w[0]! += 10000 - w.reduce((a, b) => a + b, 0);
	return { variants, w };
}

// Growth: the bucket walks the arms once, linear in their count.
bench(
	'flags: the bucket of every hundredth of a split as its arms grow',
	({ split }) => {
		let n = 0;
		for (let at = 0; at < 10000; at += 100) n += bucket(split.variants, split.w, at).length;
		return n;
	},
	{
		setup: () => ({ split: arms_of(4) }),
		scale: (_ctx, k) => ({ split: arms_of(4 * k) })
	}
);

/** An og-a value of `n` entries, signed with the first secret. */
function cookie_of(n: number): string {
	const entries: Entry[] = Array.from({ length: n }, (_, i) => ({
		name: `flag-${i}`,
		variant: i % 2 ? 'on' : 'control',
		revision: i % 3,
		week: 2900 + (i % 5)
	}));
	return encode(entries, 'old-secret');
}

// Growth: parsing and verifying og-a is linear in its entries; a rotated secret verifies on the
// second try.
bench(
	'flags: og-a parsed and verified under two secrets as its entries grow',
	({ value }) => {
		const r = decode(value, ['new-secret', 'old-secret']);
		return r.state === 'ok' ? r.entries.size : 0;
	},
	{
		setup: () => ({ value: cookie_of(10) }),
		scale: (_ctx, k) => ({ value: cookie_of(10 * k) })
	}
);
