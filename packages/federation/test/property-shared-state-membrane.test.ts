// The shared-state membrane's rule, as a property: no function a caller hands in (a callback, a
// set-like's size/has/keys, a valueOf) and no value a method returns is ever a raw object of the
// page store, and nothing but plain data ever lands in it. Every method of Map, Set, Array, Date,
// RegExp and Object.prototype is driven, read from the runtime, so a method a new engine adds is
// driven too.
import { types } from 'node:util';
import { describe, expect, it } from 'vitest';
import { fc, sim_params } from '@ogygia/config/sim';
import { stringify } from 'devalue';
import { SharedState } from '../src/shared-state.ts';

type Kind = 'm' | 's' | 'a' | 'd' | 'r' | 'o';

/** Every method a value of each kind answers, Object.prototype's included. */
function methods_of(proto: object): PropertyKey[] {
	const own = (p: object) =>
		Reflect.ownKeys(p).filter(
			(k) =>
				k !== 'constructor' && typeof Object.getOwnPropertyDescriptor(p, k)?.value === 'function'
		);
	return [...new Set([...own(proto), ...own(Object.prototype)])];
}

const METHODS: Record<Kind, PropertyKey[]> = {
	m: methods_of(Map.prototype),
	s: methods_of(Set.prototype),
	a: methods_of(Array.prototype),
	d: methods_of(Date.prototype),
	r: methods_of(RegExp.prototype),
	o: methods_of(Object.prototype)
};

const KEYS = ['x', 'y', '0', '1', 'length'];

type Arg =
	| { t: 'prim'; v: unknown }
	| { t: 'plain' }
	| { t: 'spy'; returns: Returns }
	| { t: 'setlike'; size: number; has: boolean; yields: Arg[] }
	| { t: 'valueof' }
	| { t: 'read'; at: Kind }
	| { t: 'seen'; i: number };
type Returns = 'nothing' | 'true' | 'number' | 'function' | 'class' | 'seen' | 'throw';

type Op =
	| { t: 'call'; at: Kind; method: PropertyKey; args: Arg[] }
	| { t: 'write'; at: Kind; key: string; arg: Arg }
	| { t: 'delete'; at: Kind; key: string }
	| { t: 'assign'; at: Kind; key: string; arg: Arg }
	| { t: 'look'; at: Kind; how: Look };
type Look = 'describe' | 'spread' | 'values';

const prim = fc.oneof(
	fc.integer({ min: -1, max: 3 }),
	fc.constantFrom('b', 'c', 'z', 'q', 'x', '', -0, undefined, null, true, 2n, Symbol.for('og.prop'))
);

const returns = fc.constantFrom<Returns>(
	'nothing',
	'true',
	'number',
	'function',
	'class',
	'seen',
	'throw'
);

const leaf_arg: fc.Arbitrary<Arg> = fc.oneof(
	{ weight: 3, arbitrary: prim.map((v) => ({ t: 'prim', v }) as const) },
	{ weight: 2, arbitrary: fc.constant({ t: 'plain' } as const) },
	{ weight: 4, arbitrary: returns.map((r) => ({ t: 'spy', returns: r }) as const) },
	{ weight: 1, arbitrary: fc.constant({ t: 'valueof' } as const) },
	{
		weight: 2,
		arbitrary: fc
			.constantFrom<Kind>('m', 's', 'a', 'd', 'r', 'o')
			.map((at) => ({ t: 'read', at }) as const)
	},
	{ weight: 1, arbitrary: fc.nat({ max: 20 }).map((i) => ({ t: 'seen', i }) as const) }
);

const arg: fc.Arbitrary<Arg> = fc.oneof(
	{ weight: 4, arbitrary: leaf_arg },
	{
		weight: 2,
		arbitrary: fc.record({
			t: fc.constant('setlike' as const),
			size: fc.integer({ min: 0, max: 4 }),
			has: fc.boolean(),
			yields: fc.array(leaf_arg, { maxLength: 4 })
		})
	}
);

const kind = fc.constantFrom<Kind>('m', 's', 'a', 'd', 'r', 'o');

const op: fc.Arbitrary<Op> = fc.oneof(
	{
		weight: 6,
		arbitrary: kind.chain((at) =>
			fc.record({
				t: fc.constant('call' as const),
				at: fc.constant(at),
				method: fc.constantFrom(...METHODS[at]),
				args: fc.array(arg, { maxLength: 3 })
			})
		)
	},
	{
		weight: 1,
		arbitrary: fc.record({
			t: fc.constant('write' as const),
			at: kind,
			key: fc.constantFrom(...KEYS),
			arg
		})
	},
	{
		weight: 1,
		arbitrary: fc.record({
			t: fc.constant('delete' as const),
			at: kind,
			key: fc.constantFrom(...KEYS)
		})
	},
	{
		weight: 1,
		arbitrary: fc.record({
			t: fc.constant('look' as const),
			at: kind,
			how: fc.constantFrom<Look>('describe', 'spread', 'values')
		})
	},
	{
		weight: 1,
		arbitrary: fc.record({
			t: fc.constant('assign' as const),
			at: kind,
			key: fc.constantFrom(...KEYS),
			arg
		})
	}
);

class Live {
	n = 1;
}

/** Every object the page store holds under `name`, walked on the raw store (no proxy in reach). */
function store_objects(value: unknown, into: WeakSet<object>, found: unknown[]): void {
	const seen = new Set<object>();
	const walk = (v: unknown): void => {
		if (typeof v === 'function') found.push(v);
		if (v === null || typeof v !== 'object' || seen.has(v)) return;
		seen.add(v);
		into.add(v);
		if (types.isProxy(v)) found.push(v);
		if (v instanceof Map) {
			for (const [k, x] of v) {
				walk(k);
				walk(x);
			}
		} else if (v instanceof Set) {
			for (const x of v) walk(x);
		}
		for (const k of Reflect.ownKeys(v)) {
			const d = Object.getOwnPropertyDescriptor(v, k)!;
			if ('get' in d) found.push(`an accessor at ${String(k)}`);
			else walk(d.value);
		}
	};
	walk(value);
}

function page_value(name: string): unknown {
	const g = globalThis as Record<symbol, { map: Map<string, { value: unknown }> }>;
	return g[Symbol.for('ogygia.shared')].map.get(name)!.value;
}

let runs = 0;

function describe_op(o: Op): string {
	return JSON.stringify(o, (_, v: unknown) =>
		typeof v === 'symbol' || typeof v === 'bigint' ? String(v) : v
	);
}

/** Runs `ops` on a fresh state and returns the first broken rule, or null. */
function run(ops: Op[]): string | null {
	const name = `t.prop.membrane.${String(runs++)}`;
	const state = new SharedState<Record<Kind, unknown>>(name, {
		m: new Map<unknown, unknown>([
			[{ k: 1 }, { v: 1 }],
			['b', { v: 2 }],
			['c', 3]
		]),
		s: new Set<unknown>([{ n: 1 }, { n: 2 }, 'z']),
		a: [{ i: 0 }, { i: 1 }, 2],
		d: new Date(0),
		r: /a/g,
		o: { x: { deep: [1] }, y: 2 }
	});
	const ever_raw = new WeakSet<object>();
	const handed: unknown[] = [];
	const seen: unknown[] = [];
	const note = (v: unknown) => {
		handed.push(v);
		if (v !== null && (typeof v === 'object' || typeof v === 'function')) seen.push(v);
	};

	const reply = (r: Returns): unknown => {
		switch (r) {
			case 'nothing':
				return undefined;
			case 'true':
				return true;
			case 'number':
				return 1;
			case 'function':
				return () => 1;
			case 'class':
				return new Live();
			case 'seen':
				return seen[seen.length - 1];
			case 'throw':
				throw new Error('a callback threw');
		}
	};

	const read = (at: Kind): unknown => {
		const box = state.current[at];
		if (box instanceof Map) return [...box.values()][0];
		if (box instanceof Set) return [...box][0];
		if (Array.isArray(box)) return box[0];
		if (box !== null && typeof box === 'object' && at === 'o') return (box as { x: unknown }).x;
		return box;
	};

	const make = (a: Arg): unknown => {
		switch (a.t) {
			case 'prim':
				return a.v;
			case 'plain':
				return { p: [1] };
			case 'spy':
				return function spy(this: unknown, ...args: unknown[]) {
					note(this);
					for (const x of args) note(x);
					return reply(a.returns);
				};
			case 'valueof':
				return {
					valueOf(this: unknown) {
						note(this);
						return 1;
					},
					toString(this: unknown) {
						note(this);
						return 'a';
					}
				};
			case 'read':
				return read(a.at);
			case 'seen':
				return seen[a.i % Math.max(seen.length, 1)];
			case 'setlike': {
				const yields = a.yields.map(make);
				return {
					get size() {
						note(this);
						return a.size;
					},
					has(this: unknown, v: unknown) {
						note(this);
						note(v);
						return a.has;
					},
					keys(this: unknown) {
						note(this);
						let i = 0;
						return {
							next(this: unknown, ...args: unknown[]) {
								note(this);
								for (const x of args) note(x);
								return i < yields.length ? { value: yields[i++], done: false } : { done: true };
							},
							return(this: unknown) {
								note(this);
								return {};
							}
						};
					}
				};
			}
		}
	};

	const take = (v: unknown, depth = 0): void => {
		note(v);
		if (depth > 2 || v === null || typeof v !== 'object' || types.isProxy(v)) return;
		if (typeof (v as Iterator<unknown>).next === 'function') {
			for (let i = 0; i < 8; i++) {
				const r = (v as Iterator<unknown>).next();
				if (r.done) break;
				take(r.value, depth + 1);
			}
		} else if (v instanceof Map) {
			for (const [k, x] of v) {
				take(k, depth + 1);
				take(x, depth + 1);
			}
		} else if (v instanceof Set || Array.isArray(v)) {
			for (const x of v as Iterable<unknown>) take(x, depth + 1);
		} else {
			for (const k of Object.keys(v)) take((v as Record<string, unknown>)[k], depth + 1);
		}
	};

	const broken = (): string | null => {
		const found: unknown[] = [];
		store_objects(page_value(name), ever_raw, found);
		if (found.length) return `the store holds a function, accessor or proxy: ${String(found[0])}`;
		try {
			stringify(page_value(name));
		} catch (e) {
			return `the store is not plain data: ${String(e)}`;
		}
		for (const v of handed) {
			if (v !== null && typeof v === 'object' && ever_raw.has(v)) {
				return `a raw stored object reached caller code: ${JSON.stringify(v) ?? String(v)}`;
			}
		}
		handed.length = 0;
		return null;
	};

	store_objects(page_value(name), ever_raw, []);
	for (const o of ops) {
		const box = state.current[o.at] as Record<PropertyKey, unknown>;
		try {
			switch (o.t) {
				case 'call': {
					const fn = box[o.method];
					if (typeof fn === 'function') take(Reflect.apply(fn, box, o.args.map(make)));
					else take(fn);
					break;
				}
				case 'write':
					box[o.key] = make(o.arg);
					break;
				case 'delete':
					delete box[o.key];
					break;
				case 'assign':
					Object.assign(box, { [o.key]: make(o.arg) });
					break;
				case 'look':
					if (o.how === 'describe') take(Object.getOwnPropertyDescriptors(box));
					else if (o.how === 'values') take(Object.values(box));
					else take([...(box as unknown as Iterable<unknown>)]);
					break;
			}
			// oxlint-disable-next-line ogygia/no-silent-failures -- a rejected write or a callback that threw is a legal outcome here; the rule checked after it is what the property asserts
		} catch {}
		const why = broken();
		if (why) return `${why} (after ${describe_op(o)})`;
	}
	return null;
}

describe('the shared-state membrane, driven by every built-in method', () => {
	it('no caller function or returned value is ever a raw stored object, and the store stays plain', () => {
		fc.assert(
			fc.property(fc.array(op, { minLength: 1, maxLength: 8 }), (ops) => {
				const why = run(ops);
				if (why) throw new Error(why);
			}),
			{ ...sim_params({ runs: 1500, seed: 20261219 }) }
		);
	});

	it('every method, with every kind of caller function, hands out no raw stored object', () => {
		const spy = (returns: Returns): Arg => ({ t: 'spy', returns });
		const setlike = (size: number, has: boolean, yields: Arg[]): Arg => ({
			t: 'setlike',
			size,
			has,
			yields
		});
		const patterns: Arg[][] = [
			[],
			[spy('nothing')],
			[spy('true')],
			[spy('seen')],
			[{ t: 'plain' }, spy('nothing')],
			[{ t: 'prim', v: 'q' }, spy('seen')],
			[{ t: 'prim', v: 'b' }],
			[
				{ t: 'prim', v: 'b' },
				{ t: 'read', at: 'm' }
			],
			[{ t: 'read', at: 's' }],
			[{ t: 'valueof' }, { t: 'valueof' }],
			[setlike(9, true, [])],
			[setlike(9, false, [])],
			[
				setlike(0, true, [
					{ t: 'read', at: 's' },
					{ t: 'prim', v: 'z' }
				])
			],
			[
				setlike(0, false, [
					{ t: 'read', at: 's' },
					{ t: 'prim', v: 'q' }
				])
			]
		];
		const broken: string[] = [];
		for (const at of Object.keys(METHODS) as Kind[]) {
			for (const method of METHODS[at]) {
				for (const args of patterns) {
					const why = run([
						{ t: 'call', at, method, args },
						{ t: 'look', at, how: 'describe' }
					]);
					if (why) broken.push(why);
				}
			}
			for (const how of ['describe', 'spread', 'values'] as const) {
				const why = run([{ t: 'look', at, how }]);
				if (why) broken.push(why);
			}
		}
		expect(broken).toEqual([]);
	});
});
