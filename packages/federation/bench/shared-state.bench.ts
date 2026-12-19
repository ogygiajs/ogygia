// Nested writes to one page-wide SharedState through its mutation proxy: a cart's counter, its
// list of item ids, its list of line objects, its map of quantities and its record of notes,
// written the way an island's click handler writes them.
import { bench } from '@bench/heisenbench/bench';
import { SharedState } from '../src/shared-state.ts';

interface CartState {
	count: number;
	ids: string[];
	lines: { id: string; qty: number }[];
	qty: Map<string, number>;
	notes: Record<string, string>;
	tags: Set<string>;
}

let made = 0;

/** A fresh cart under its own name, so no run sees another's writes. */
function cart(n: number): SharedState<CartState> {
	return new SharedState<CartState>(`bench.cart.${made++}`, {
		count: 0,
		ids: Array.from({ length: n }, (_, i) => `id-${i}`),
		lines: Array.from({ length: n }, (_, i) => ({ id: `id-${i}`, qty: 1 })),
		qty: new Map(Array.from({ length: n }, (_, i) => [`id-${i}`, 1])),
		notes: Object.fromEntries(Array.from({ length: n }, (_, i) => [`id-${i}`, 'gift'])),
		tags: new Set(Array.from({ length: n }, (_, i) => `tag-${i}`))
	});
}

bench(
	'shared state: twenty nested number writes',
	({ s }) => {
		for (let i = 0; i < 20; i++) s.current.count = i;
		return s.current.count;
	},
	{ setup: () => ({ s: cart(20) }) }
);

bench(
	'shared state: pushing twenty item ids onto a list of twenty',
	({ s }) => {
		for (let i = 0; i < 20; i++) s.current.ids.push(`new-${i}`);
		return s.current.ids.length;
	},
	{ setup: () => ({ s: cart(20) }) }
);

bench(
	'shared state: pushing twenty line objects onto a list of twenty',
	({ s }) => {
		for (let i = 0; i < 20; i++) s.current.lines.push({ id: `new-${i}`, qty: i });
		return s.current.lines.length;
	},
	{ setup: () => ({ s: cart(20) }) }
);

bench(
	'shared state: reversing a list of twenty line objects',
	({ s }) => {
		s.current.lines.reverse();
		return s.current.lines.length;
	},
	{ setup: () => ({ s: cart(20) }), scale: (_ctx, k) => ({ s: cart(20 * k) }) }
);

bench(
	'shared state: twenty Map.set calls on a map of twenty',
	({ s }) => {
		for (let i = 0; i < 20; i++) s.current.qty.set(`id-${i}`, i);
		return s.current.qty.size;
	},
	{ setup: () => ({ s: cart(20) }) }
);

bench(
	'shared state: deleting twenty notes from a record of twenty',
	({ s }) => {
		for (let i = 0; i < 20; i++) delete s.current.notes[`id-${i}`];
		return Object.keys(s.current.notes).length;
	},
	{ setup: () => ({ s: cart(20) }) }
);

bench(
	'shared state: reading the quantity of twenty line objects',
	({ s }) => {
		let n = 0;
		for (let i = 0; i < 20; i++) n += s.current.lines[i]!.qty;
		return n;
	},
	{ setup: () => ({ s: cart(20) }) }
);

bench(
	'shared state: twenty Map.get calls on a map of twenty',
	({ s }) => {
		let n = 0;
		for (let i = 0; i < 20; i++) n += s.current.qty.get(`id-${i}`)!;
		return n;
	},
	{ setup: () => ({ s: cart(20) }) }
);

bench(
	'shared state: iterating a map of twenty',
	({ s }) => {
		let n = 0;
		for (const [, q] of s.current.qty) n += q;
		return n;
	},
	{ setup: () => ({ s: cart(20) }), scale: (_ctx, k) => ({ s: cart(20 * k) }) }
);

bench(
	'shared state: iterating a list of twenty line objects',
	({ s }) => {
		let n = 0;
		for (const line of s.current.lines) n += line.qty;
		return n;
	},
	{ setup: () => ({ s: cart(20) }), scale: (_ctx, k) => ({ s: cart(20 * k) }) }
);

bench(
	'shared state: twenty Map.has calls on a map of twenty',
	({ s }) => {
		let n = 0;
		for (let i = 0; i < 20; i++) if (s.current.qty.has(`id-${i}`)) n++;
		return n;
	},
	{ setup: () => ({ s: cart(20) }) }
);

bench(
	'shared state: iterating a set of twenty tags',
	({ s }) => {
		let n = 0;
		for (const tag of s.current.tags) n += tag.length;
		return n;
	},
	{ setup: () => ({ s: cart(20) }), scale: (_ctx, k) => ({ s: cart(20 * k) }) }
);

bench(
	'shared state: forEach over a set of twenty tags',
	({ s }) => {
		let n = 0;
		s.current.tags.forEach((tag) => (n += tag.length));
		return n;
	},
	{ setup: () => ({ s: cart(20) }) }
);

bench('shared state: the first door to a cart of twenty', () => cart(20).current.count);

bench(
	'shared state: twenty Map.delete calls on a map of twenty',
	({ s }) => {
		for (let i = 0; i < 20; i++) s.current.qty.delete(`id-${i}`);
	},
	{ setup: () => ({ s: cart(20) }) }
);

bench(
	'shared state: a union of a set of twenty tags with twenty more',
	({ s, more }) => s.current.tags.union(more).size,
	{
		setup: () => ({
			s: cart(20),
			more: new Set(Array.from({ length: 20 }, (_, i) => `more-${i}`))
		})
	}
);

interface Door {
	get(): unknown;
}

bench(
	"shared state: the vanilla door's get() of a cart of twenty",
	({ door }) => (door.get() as CartState).count,
	{
		setup: () => {
			const s = cart(20);
			const g = globalThis as { ogygia?: { shared?: (name: string) => Door } };
			return { door: g.ogygia!.shared!(`bench.cart.${made - 1}`), s };
		}
	}
);

interface Upsert {
	getOrInsert(key: string, value: number): number;
}

bench(
	'shared state: twenty Map.getOrInsert calls on a map of twenty',
	({ s }) => {
		const qty = s.current.qty as unknown as Upsert;
		let n = 0;
		for (let i = 0; i < 20; i++) n += qty.getOrInsert(`id-${i}`, 0);
		return n;
	},
	{ setup: () => ({ s: cart(20) }) }
);

bench(
	'shared state: splicing twenty line objects out one at a time',
	({ s }) => {
		let n = 0;
		for (let i = 0; i < 20; i++) n += s.current.lines.splice(0, 1)[0]!.qty;
		return n;
	},
	{ setup: () => ({ s: cart(20) }) }
);

bench('shared state: clearing a map of twenty', ({ s }) => s.current.qty.clear(), {
	setup: () => ({ s: cart(20) })
});

bench(
	'shared state: a set of twenty tags compared with itself',
	({ s }) => s.current.tags.isSubsetOf(s.current.tags),
	{ setup: () => ({ s: cart(20) }) }
);

bench(
	'shared state: twenty Date.getTime calls',
	({ s }) => {
		let n = 0;
		for (let i = 0; i < 20; i++) n += s.current.when.getTime();
		return n;
	},
	{ setup: () => ({ s: new SharedState(`bench.when.${made++}`, { when: new Date(0) }) }) }
);

bench(
	'shared state: forEach over a map of twenty',
	({ s }) => {
		let n = 0;
		s.current.qty.forEach((v) => (n += v));
		return n;
	},
	{ setup: () => ({ s: cart(20) }) }
);

interface Computed {
	getOrInsertComputed(key: string, make: (key: string) => number): number;
}

bench(
	'shared state: twenty Map.getOrInsertComputed calls, half of them new keys',
	({ s }) => {
		const qty = s.current.qty as unknown as Computed;
		let n = 0;
		for (let i = 0; i < 20; i++) n += qty.getOrInsertComputed(`id-${i * 2}`, (k) => k.length);
		return n;
	},
	{ setup: () => ({ s: cart(20) }) }
);

bench(
	'shared state: adding twenty tags to a set of twenty, half of them held already',
	({ s }) => {
		for (let i = 0; i < 20; i++) s.current.tags.add(`tag-${i * 2}`);
		return s.current.tags.size;
	},
	{ setup: () => ({ s: cart(20) }) }
);

bench(
	'shared state: deleting twenty tags from a set of twenty',
	({ s }) => {
		for (let i = 0; i < 20; i++) s.current.tags.delete(`tag-${i}`);
	},
	{ setup: () => ({ s: cart(20) }) }
);

bench('shared state: clearing a set of twenty', ({ s }) => s.current.tags.clear(), {
	setup: () => ({ s: cart(20) })
});

/** Twenty tags, half of them in a cart's set of twenty. */
function half_tags(): Set<string> {
	return new Set(Array.from({ length: 20 }, (_, i) => `tag-${i * 2}`));
}

bench(
	'shared state: the intersection, difference and symmetric difference of a set of twenty with twenty more',
	({ s, other }) =>
		s.current.tags.intersection(other).size +
		s.current.tags.difference(other).size +
		s.current.tags.symmetricDifference(other).size,
	{ setup: () => ({ s: cart(20), other: half_tags() }) }
);

bench(
	'shared state: a set of twenty compared as a superset of, and disjoint from, twenty more',
	({ s, other }) => [s.current.tags.isSupersetOf(other), s.current.tags.isDisjointFrom(other)],
	{ setup: () => ({ s: cart(20), other: half_tags() }) }
);

/** A fresh state holding one Date and one global RegExp. */
function leaves() {
	return new SharedState(`bench.leaves.${made++}`, {
		when: new Date(0),
		re: /tag-1/g,
		other: /x/i
	});
}

bench(
	'shared state: twenty Date.setTime calls',
	({ s }) => {
		for (let i = 0; i < 20; i++) s.current.when.setTime(i);
		return s.current.when.getTime();
	},
	{ setup: () => ({ s: leaves() }) }
);

bench(
	'shared state: twenty RegExp.test calls on a global RegExp',
	({ s }) => {
		let n = 0;
		for (let i = 0; i < 20; i++) if (s.current.re.test('tag-1 tag-1')) n++;
		return n;
	},
	{ setup: () => ({ s: leaves() }) }
);

bench(
	"shared state: reading a RegExp's flags twenty times",
	({ s }) => {
		let n = 0;
		for (let i = 0; i < 20; i++) n += s.current.re.flags.length;
		return n;
	},
	{ setup: () => ({ s: leaves() }) }
);

bench(
	'shared state: compiling a RegExp from another in the state',
	({ s }) => {
		(s.current.re as unknown as { compile(p: RegExp): RegExp }).compile(s.current.other);
		return s.current.re.flags;
	},
	{ setup: () => ({ s: leaves() }) }
);

bench(
	'shared state: unshifting twenty item ids onto a list of twenty',
	({ s }) => {
		for (let i = 0; i < 20; i++) s.current.ids.unshift(`new-${i}`);
		return s.current.ids.length;
	},
	{ setup: () => ({ s: cart(20) }) }
);

bench(
	'shared state: filling a list of twenty item ids, then filling it again with the same id',
	({ s }) => {
		s.current.ids.fill('same');
		s.current.ids.fill('same');
		return s.current.ids.length;
	},
	{ setup: () => ({ s: cart(20) }) }
);

bench(
	'shared state: twenty writes of the value a field already holds',
	({ s }) => {
		for (let i = 0; i < 20; i++) s.current.notes[`id-${i}`] = 'gift';
		return s.current.count;
	},
	{ setup: () => ({ s: cart(20) }) }
);

bench(
	'shared state: reading the source, global and sticky flags of a RegExp twenty times',
	({ s }) => {
		let n = 0;
		for (let i = 0; i < 20; i++) {
			const re = s.current.re;
			if (re.global && !re.sticky) n += re.source.length;
		}
		return n;
	},
	{ setup: () => ({ s: leaves() }) }
);

bench(
	'shared state: twenty Date.getFullYear and getMonth calls',
	({ s }) => {
		let n = 0;
		for (let i = 0; i < 20; i++) n += s.current.when.getFullYear() + s.current.when.getMonth();
		return n;
	},
	{ setup: () => ({ s: leaves() }) }
);

bench(
	'shared state: unshifting twenty item ids onto a list of a thousand',
	({ s }) => {
		for (let i = 0; i < 20; i++) s.current.ids.unshift(`new-${i}`);
		return s.current.ids.length;
	},
	{ setup: () => ({ s: cart(1000) }) }
);

function binary() {
	const buf = new ArrayBuffer(64);
	return new SharedState(`bench.binary.${made++}`, {
		bytes: new Uint8Array(Array.from({ length: 64 }, (_, i) => i)),
		view: new DataView(buf),
		url: new URL('https://example.com/cart?item=1')
	});
}

bench(
	'shared state: reading the length of a Uint8Array of sixty-four twenty times',
	({ s }) => {
		let n = 0;
		for (let i = 0; i < 20; i++) n += s.current.bytes.length;
		return n;
	},
	{ setup: () => ({ s: binary() }) }
);

bench(
	'shared state: twenty index writes to a Uint8Array of sixty-four',
	({ s }) => {
		for (let i = 0; i < 20; i++) s.current.bytes[i] = 255 - i;
		return s.current.bytes[0];
	},
	{ setup: () => ({ s: binary() }) }
);

bench(
	'shared state: twenty Uint8Array.at calls on sixty-four bytes',
	({ s }) => {
		let n = 0;
		for (let i = 0; i < 20; i++) n += s.current.bytes.at(-i)!;
		return n;
	},
	{ setup: () => ({ s: binary() }) }
);

bench(
	'shared state: a Uint8Array.set of eight bytes and a write through a subarray',
	({ s }) => {
		s.current.bytes.set([9, 9, 9, 9, 9, 9, 9, 9], 8);
		s.current.bytes.subarray(16)[0] = 7;
		return s.current.bytes[16];
	},
	{ setup: () => ({ s: binary() }) }
);

bench(
	'shared state: twenty DataView.setUint16 calls',
	({ s }) => {
		for (let i = 0; i < 20; i++) s.current.view.setUint16(i * 2, i);
		return s.current.view.byteLength;
	},
	{ setup: () => ({ s: binary() }) }
);

bench(
	'shared state: reading a URL pathname twenty times, and setting a search param',
	({ s }) => {
		let n = 0;
		for (let i = 0; i < 20; i++) n += s.current.url.pathname.length;
		s.current.url.searchParams.set('item', '2');
		return n;
	},
	{ setup: () => ({ s: binary() }) }
);

/** A fresh state holding one value of each kind devalue reads through a slot. */
function every_kind() {
	return new SharedState<Record<string, unknown>>(`bench.kinds.${made++}`, {
		when: new Date(0),
		re: /tag-1/gi,
		bytes: new Uint8Array(64),
		view: new DataView(new ArrayBuffer(16)),
		buf: new ArrayBuffer(16),
		num: Object(1),
		str: Object('a'),
		url: new URL('https://example.com/cart?item=1'),
		params: new URLSearchParams('a=1&b=2')
	});
}

bench(
	'shared state: copying one value of each slot kind from another state into a new object',
	({ from, to }) => {
		const c = from.current;
		to.current.copy = { ...c };
		return to.current.copy;
	},
	{ setup: () => ({ from: every_kind(), to: every_kind() }) }
);

bench(
	'shared state: setting a param of a URLSearchParams twenty times, a URL hash, and formatting a boxed number',
	({ s }) => {
		const params = s.current.params as URLSearchParams;
		for (let i = 0; i < 20; i++) params.set('c', String(i));
		(s.current.url as URL).hash = 'top';
		return (s.current.num as number).toFixed(2);
	},
	{ setup: () => ({ s: every_kind() }) }
);
