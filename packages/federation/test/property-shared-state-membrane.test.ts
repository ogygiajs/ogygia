import { types } from 'node:util';
import { describe, expect, it } from 'vitest';
import { fc, sim_params } from '@ogygia/config/sim';
import { parse, stringify } from 'devalue';
import { SharedState } from '../src/shared-state.ts';

const TEMPORAL = (
	globalThis as unknown as { Temporal?: Record<string, { from(s: string): object }> }
).Temporal;

/** A fresh value of every kind devalue stores, under its kind's key. */
function initial(): Record<string, unknown> {
	const buf = new ArrayBuffer(8);
	const values: Record<string, unknown> = {
		m: new Map<unknown, unknown>([
			[{ k: 1 }, { v: 1 }],
			['b', { v: 2 }],
			['c', 3]
		]),
		s: new Set<unknown>([{ n: 1 }, { n: 2 }, 'z']),
		a: [{ i: 0 }, { i: 1 }, 2],
		d: new Date(0),
		r: /a/g,
		o: { x: { deep: [1] }, y: 2 },
		u8: new Uint8Array([1, 2, 3]),
		f64: new Float64Array([1.5, NaN, -0]),
		b64: new BigInt64Array([1n, -2n]),
		buf,
		view: new Int16Array(buf, 2, 2),
		dv: new DataView(buf, 0, 6),
		num: Object(1.5),
		str: Object('ab'),
		bool: Object(true),
		big: Object(2n),
		url: new URL('https://example.com/p?q=1#h'),
		params: new URLSearchParams('a=1&b=2')
	};
	if (typeof Float16Array === 'function') values.f16 = new Float16Array([1, 2]);
	if (TEMPORAL) {
		values.instant = TEMPORAL.Instant.from('2020-01-01T00:00:00Z');
		values.date = TEMPORAL.PlainDate.from('2020-01-31');
		values.duration = TEMPORAL.Duration.from('PT1H30M');
	}
	return values;
}

type Kind = string;
const KINDS: Kind[] = Object.keys(initial());

/** The prototypes a value of the kind answers from, Object.prototype left out. */
function chain(v: unknown): object[] {
	const out: object[] = [];
	for (let p = Object.getPrototypeOf(v) as object | null; p && p !== Object.prototype;) {
		out.push(p);
		p = Object.getPrototypeOf(p) as object | null;
	}
	return out;
}

function own_keys(protos: object[], pick: (d: PropertyDescriptor) => boolean): PropertyKey[] {
	const keys = protos.flatMap((p) =>
		Reflect.ownKeys(p).filter(
			(k) => k !== 'constructor' && pick(Object.getOwnPropertyDescriptor(p, k)!)
		)
	);
	return [...new Set(keys)];
}

const is_method = (d: PropertyDescriptor) => typeof d.value === 'function';
const OBJECT_METHODS = own_keys([Object.prototype], is_method);

/** Every method a value of each kind answers, Object.prototype's included. */
const METHODS: Record<Kind, PropertyKey[]> = Object.fromEntries(
	Object.entries(initial()).map(([k, v]) => [
		k,
		[...new Set([...own_keys(chain(v), is_method), ...OBJECT_METHODS])]
	])
);

/** Every getter a value of each kind answers. */
const GETTERS: Record<Kind, PropertyKey[]> = Object.fromEntries(
	Object.entries(initial()).map(([k, v]) => [k, own_keys(chain(v), (d) => d.get !== undefined)])
);

/** Every key a write or delete may name on each kind: setters and lastIndex included. */
const WRITE_KEYS: Record<Kind, string[]> = Object.fromEntries(
	Object.entries(initial()).map(([k, v]) => [
		k,
		[
			'x',
			'y',
			'0',
			'1',
			'length',
			...(k === 'r' ? ['lastIndex'] : []),
			...own_keys(chain(v), (d) => d.set !== undefined).filter(
				(x): x is string => typeof x === 'string'
			)
		]
	])
);

type Arg =
	| { t: 'prim'; v: unknown }
	| { t: 'plain' }
	| { t: 'spy'; returns: Returns }
	| { t: 'setlike'; size: number; has: boolean; yields: Arg[] }
	| { t: 'valueof' }
	| { t: 'read'; at: Kind }
	| { t: 'seen'; i: number }
	| { t: 'again' }
	| { t: 'nest'; at: Kind }
	| { t: 'pure'; returns: Pure };
type Pure = 'first' | 'true' | 'zero';
type Returns = 'nothing' | 'true' | 'number' | 'function' | 'class' | 'seen' | 'throw';

type Op =
	| { t: 'call'; at: Kind; method: PropertyKey; args: Arg[] }
	| { t: 'write'; at: Kind; key: string; arg: Arg }
	| { t: 'delete'; at: Kind; key: string }
	| { t: 'assign'; at: Kind; key: string; arg: Arg }
	| { t: 'look'; at: Kind; how: Look }
	| { t: 'get'; at: Kind; key: PropertyKey };
type Look = 'describe' | 'spread' | 'values';

const prim = fc.oneof(
	fc.integer({ min: -1, max: 3 }),
	fc.constantFrom(
		'b',
		'c',
		'z',
		'q',
		'x',
		'',
		-0,
		NaN,
		undefined,
		null,
		true,
		2n,
		Symbol.for('og.prop')
	)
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
	{ weight: 2, arbitrary: fc.constantFrom(...KINDS).map((at) => ({ t: 'read', at }) as const) },
	{ weight: 1, arbitrary: fc.nat({ max: 20 }).map((i) => ({ t: 'seen', i }) as const) },
	{ weight: 1, arbitrary: fc.constant({ t: 'again' } as const) }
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

const kind = fc.constantFrom(...KINDS);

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
		weight: 2,
		arbitrary: kind.chain((at) =>
			fc.record({
				t: fc.constant('write' as const),
				at: fc.constant(at),
				key: fc.constantFrom(...WRITE_KEYS[at]!),
				arg
			})
		)
	},
	{
		weight: 1,
		arbitrary: kind.chain((at) =>
			fc.record({
				t: fc.constant('delete' as const),
				at: fc.constant(at),
				key: fc.constantFrom(...WRITE_KEYS[at]!)
			})
		)
	},
	{
		weight: 1,
		arbitrary: kind
			.filter((at) => GETTERS[at]!.length > 0)
			.chain((at) =>
				fc.record({
					t: fc.constant('get' as const),
					at: fc.constant(at),
					key: fc.constantFrom(...GETTERS[at]!)
				})
			)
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
		arbitrary: kind.chain((at) =>
			fc.record({
				t: fc.constant('assign' as const),
				at: fc.constant(at),
				key: fc.constantFrom(...WRITE_KEYS[at]!),
				arg
			})
		)
	}
);

class Live {
	n = 1;
}

/** Every object the page store holds under `name`, walked on the raw store (no proxy in reach). */
function store_objects(value: unknown, into: WeakSet<object>, found: unknown[]): void {
	const seen = new Set<object>();
	const walk = (v: unknown): void => {
		if (typeof v === 'function' || typeof v === 'symbol') found.push(v);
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
		} else if (ArrayBuffer.isView(v)) walk(v.buffer);
		for (const k of Reflect.ownKeys(v)) {
			const d = Object.getOwnPropertyDescriptor(v, k)!;
			if ('get' in d) found.push(`an accessor at ${String(k)}`);
			else walk(d.value);
		}
	};
	walk(value);
}

function page_entry(name: string): { value: unknown; version: number } {
	const g = globalThis as Record<symbol, { map: Map<string, { value: unknown; version: number }> }>;
	return g[Symbol.for('ogygia.shared')].map.get(name)!;
}

function page_value(name: string): unknown {
	return page_entry(name).value;
}

let runs = 0;

function describe_op(o: Op): string {
	return JSON.stringify(o, (_, v: unknown) =>
		typeof v === 'symbol' || typeof v === 'bigint' ? String(v) : v
	);
}

/** One value of the kind at `at` to hand back in as an argument: a member, or the value. */
function pick(root: Record<Kind, unknown>, at: Kind): unknown {
	const box = root[at];
	if (box instanceof Map) return [...box.values()][0];
	if (box instanceof Set) return [...box][0];
	if (Array.isArray(box)) return box[0];
	if (box !== null && typeof box === 'object' && at === 'o') return (box as { x: unknown }).x;
	return box;
}

/** Applies `o` to `root`, making each argument with `make`, and returns what it gave back. */
function apply_op(
	o: Op,
	root: Record<Kind, unknown>,
	make: (a: Arg, call: unknown[]) => unknown
): unknown {
	const box = root[o.at] as Record<PropertyKey, unknown>;
	const one = (a: Arg) => make(a, []);
	switch (o.t) {
		case 'call': {
			const fn = box[o.method];
			if (typeof fn !== 'function') return fn;
			const args: unknown[] = [];
			for (const a of o.args) args.push(make(a, args));
			return Reflect.apply(fn, box, args);
		}
		case 'get':
			return box[o.key];
		case 'write':
			box[o.key] = one(o.arg);
			return undefined;
		case 'delete':
			return delete box[o.key];
		case 'assign':
			return Object.assign(box, { [o.key]: one(o.arg) });
		case 'look':
			if (o.how === 'describe') return Object.getOwnPropertyDescriptors(box);
			if (o.how === 'values') return Object.values(box);
			return [...(box as unknown as Iterable<unknown>)];
	}
}

/** Every prototype a typed array, ArrayBuffer or DataView of `initial()` answers from. */
const BINARY_PROTOS: object[] = [
	...new Set(
		Object.values(initial())
			.filter((v) => ArrayBuffer.isView(v) || v instanceof ArrayBuffer)
			.flatMap(chain)
	)
];

/** Wraps every method and getter on `protos` so it hands its `this` and arguments to `note`,
 *  as page code that patched them after ogygia loaded would see them. Returns the undo. */
function patch_members(protos: object[], note: (v: unknown) => void): () => void {
	const undo: [object, PropertyKey, PropertyDescriptor][] = [];
	const put = (proto: object, key: PropertyKey, d: PropertyDescriptor) => {
		undo.push([proto, key, Object.getOwnPropertyDescriptor(proto, key)!]);
		Object.defineProperty(proto, key, d);
	};
	for (const proto of protos) {
		for (const key of Reflect.ownKeys(proto)) {
			const d = Object.getOwnPropertyDescriptor(proto, key)!;
			if (key === 'constructor' || !d.configurable) continue;
			const method = d.value as ((...a: unknown[]) => unknown) | undefined;
			const getter = Reflect.get(d, 'get') as (() => unknown) | undefined;
			if (typeof method === 'function') {
				put(proto, key, {
					...d,
					value(this: unknown, ...a: unknown[]) {
						note(this);
						for (const x of a) note(x);
						return Reflect.apply(method, this, a);
					}
				});
			} else if (getter) {
				put(proto, key, {
					...d,
					get(this: unknown) {
						note(this);
						return Reflect.apply(getter, this, []);
					}
				});
			}
		}
	}
	return () => {
		for (const [proto, key, d] of undo) Object.defineProperty(proto, key, d);
	};
}

/** Runs `ops` on a fresh state and returns the first broken rule, or null. */
function run(ops: Op[]): string | null {
	const name = `t.prop.membrane.${String(runs++)}`;
	const state = new SharedState<Record<Kind, unknown>>(name, initial());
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

	const make = (a: Arg, call: unknown[]): unknown => {
		switch (a.t) {
			case 'prim':
				return a.v;
			case 'plain':
				return { p: [1] };
			case 'again':
				return call.length > 0 ? call[call.length - 1] : { p: [2] };
			case 'nest':
				return { inner: pick(state.current, a.at) };
			case 'pure':
				return pure(a.returns);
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
				return pick(state.current, a.at);
			case 'seen':
				return seen[a.i % Math.max(seen.length, 1)];
			case 'setlike': {
				const yields = a.yields.map((y) => make(y, []));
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
		if (found.length)
			return `the store holds a function, symbol, accessor or proxy: ${String(found[0])}`;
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
	let patched_on = false;
	const unpatch = patch_members(BINARY_PROTOS, (v) => {
		if (patched_on) note(v);
	});
	const was = Object.getOwnPropertyDescriptor(Object.prototype, Symbol.toPrimitive);
	Object.defineProperty(Object.prototype, Symbol.toPrimitive, {
		configurable: true,
		writable: true,
		value(this: unknown, hint: string) {
			note(this);
			return hint === 'string' ? 'o' : 1;
		}
	});
	try {
		for (const o of ops) {
			patched_on = true;
			try {
				take(apply_op(o, state.current, make));
				// oxlint-disable-next-line ogygia/no-silent-failures -- a rejected write or a callback that threw is a legal outcome here; the rule checked after it is what the property asserts
			} catch {
			} finally {
				patched_on = false;
			}
			const why = broken();
			if (why) return `${why} (after ${describe_op(o)})`;
		}
	} finally {
		unpatch();
		if (was) Object.defineProperty(Object.prototype, Symbol.toPrimitive, was);
		else Reflect.deleteProperty(Object.prototype, Symbol.toPrimitive);
	}
	return null;
}

function pure(returns: Pure): (...args: unknown[]) => unknown {
	if (returns === 'first') return (...args) => args[0];
	if (returns === 'true') return () => true;
	return () => 0;
}

const TYPED = Object.getPrototypeOf(Uint8Array) as abstract new () => ArrayLike<unknown>;

/** A value as text, the same for a plain value and the state's view of it: every kind's
 *  contents by its public interface, own properties, NaN and -0, and which objects are one. */
function deep(value: unknown, stamps?: WeakMap<object, number>, aliases = true): string {
	const ids = new Map<object, number>();
	const stamp = (x: object): string => {
		if (!stamps) return '';
		if (!stamps.has(x)) stamps.set(x, runs++);
		return `@${String(stamps.get(x))}`;
	};
	const enc = (x: unknown, depth: number): string => {
		if (typeof x === 'number') return Object.is(x, -0) ? '-0' : String(x);
		if (typeof x === 'bigint') return `${String(x)}n`;
		if (typeof x === 'string') return JSON.stringify(x);
		if (typeof x === 'symbol') return `sym(${String(x.description)})`;
		if (typeof x === 'function') return 'fn';
		if (x === null || typeof x !== 'object') return String(x);
		const id = ids.get(x);
		if (id !== undefined && aliases) return `#${String(id)}`;
		ids.set(x, ids.size);
		if (depth > 5) return '…';
		const proto = Object.getPrototypeOf(x) as { constructor?: { name?: string } } | null;
		const iterates = typeof (x as Partial<Iterator<unknown>>).next === 'function';
		let kind = proto === null ? 'null' : String(proto.constructor?.name);
		if (iterates) kind = 'Iterator';
		const next = (y: unknown) => enc(y, depth + 1);
		let body = '';
		let skip: (k: PropertyKey) => boolean = () => false;
		if (x instanceof Map) body = [...x].map(([k, y]) => `${next(k)}=>${next(y)}`).join(',');
		else if (x instanceof Set) body = [...x].map(next).join(',');
		else if (x instanceof Date) body = String(x.getTime());
		else if (x instanceof RegExp) body = `${x.source}/${x.flags}@${next(x.lastIndex)}`;
		else if (x instanceof TYPED) {
			const view = x as unknown as Uint8Array;
			body = `${Array.from({ length: view.length }, (_, i) => next(view[i])).join(',')} in ${next(view.buffer)}@${String(view.byteOffset)}`;
			skip = (k) => typeof k === 'string' && /^\d+$/.test(k);
		} else if (x instanceof DataView) {
			body = `${next(x.buffer)}@${String(x.byteOffset)}+${String(x.byteLength)}`;
		} else if (x instanceof ArrayBuffer) body = Array.from(new Uint8Array(x.slice(0))).join(',');
		else if (
			x instanceof Number ||
			x instanceof String ||
			x instanceof Boolean ||
			x instanceof BigInt
		) {
			body = next((x as { valueOf(): unknown }).valueOf());
		} else if (Object.prototype.toString.call(x).startsWith('[object Temporal.')) body = String(x);
		else if (x instanceof URL) body = x.href;
		else if (x instanceof URLSearchParams) body = x.toString();
		else if (typeof (x as Iterator<unknown>).next === 'function') {
			const items: string[] = [];
			for (let i = 0; i < 10; i++) {
				const r = (x as Iterator<unknown>).next();
				if (r.done) break;
				items.push(next(r.value));
			}
			body = items.join(',');
		}
		const own = Reflect.ownKeys(x)
			.filter((k) => !skip(k))
			.map((k) => {
				const d = Object.getOwnPropertyDescriptor(x, k)!;
				return `${String(k)}:${'value' in d ? next(d.value) : 'accessor'}`;
			});
		return `${kind}${stamp(x)}(${body}){${own.join(',')}}`;
	};
	return enc(value, 0);
}

/** Whether `root` holds only what the membrane lets in: no function, accessor or symbol, and devalue copies it. */
function holds_plain(root: unknown): boolean {
	const found: unknown[] = [];
	store_objects(root, new WeakSet(), found);
	if (found.length > 0) return false;
	try {
		stringify(root);
		return true;
	} catch {
		return false;
	}
}

function is_refusal(e: unknown): boolean {
	return (e as { code?: unknown } | null)?.code === 'shared_state_not_plain';
}

/** Runs `ops` on a fresh state and on a plain copy side by side, and returns the first
 *  difference: what each answered or threw, what each holds after, and whether the state
 *  published exactly when the plain copy changed. A write the membrane refuses must leave the
 *  store as it was and publish nothing; the plain copy then skips that operation. */
async function run_beside(ops: Op[]): Promise<string | null> {
	const name = `t.prop.beside.${String(runs++)}`;
	const state = new SharedState<Record<Kind, unknown>>(name, initial());
	const plain = initial();
	const maker =
		(root: () => Record<Kind, unknown>, copies: boolean) =>
		(a: Arg, call: unknown[]): unknown => {
			switch (a.t) {
				case 'prim':
					return a.v;
				case 'plain':
					return { p: [1] };
				case 'again':
					return call.length > 0 ? call[call.length - 1] : { p: [2] };
				case 'pure':
					return pure(a.returns);
				case 'read':
					return pick(root(), a.at);
				case 'nest': {
					const inner = pick(root(), a.at);
					return { inner: copies ? parse(stringify(inner)) : inner };
				}
				case 'setlike': {
					const yields = a.yields.map((y) => maker(root, copies)(y, []));
					return {
						size: a.size,
						has: () => a.has,
						keys: () => yields[Symbol.iterator]()
					};
				}
				default:
					return undefined;
			}
		};
	const on_state = maker(() => state.current, false);
	const on_plain = maker(() => plain, true);
	const outcome = (go: () => unknown): { threw?: unknown; gave?: string } => {
		try {
			return { gave: deep(go(), undefined, false) };
		} catch (e) {
			return { threw: e };
		}
	};
	const name_of = (e: unknown) => (e as Error | null)?.constructor?.name ?? String(e);
	const stamps = new WeakMap<object, number>();
	for (const o of ops) {
		const op = describe_op(o);
		const store_before = deep(page_value(name));
		const plain_before = deep(plain, stamps);
		const version = page_entry(name).version;
		const s = outcome(() => apply_op(o, state.current, on_state));
		await Promise.resolve();
		const published = page_entry(name).version - version;
		if ('threw' in s && is_refusal(s.threw)) {
			if (deep(page_value(name)) !== store_before)
				return `a refused write changed the store (${op})`;
			if (published !== 0) return `a refused write published (${op})`;
			const p = outcome(() => apply_op(o, plain, on_plain));
			if (!('threw' in p) && holds_plain(plain)) {
				return `the state refused a write a plain value keeps as plain data: ${String(s.threw)} (${op})`;
			}
			return null;
		}
		const p = outcome(() => apply_op(o, plain, on_plain));
		if ('threw' in s !== 'threw' in p) {
			const said = (r: typeof s) => ('threw' in r ? `threw ${String(r.threw)}` : `gave ${r.gave!}`);
			return `the state ${said(s)} where a plain value ${said(p)} (${op})`;
		}
		if ('threw' in s && name_of(s.threw) !== name_of(p.threw)) {
			return `the state threw ${String(s.threw)} where a plain value threw ${String(p.threw)} (${op})`;
		}
		if (s.gave !== p.gave)
			return `the state gave ${s.gave!} where a plain value gave ${p.gave!} (${op})`;
		const plain_after = deep(plain);
		const store_after = deep(page_value(name));
		if (store_after !== plain_after) {
			return `the store holds ${store_after} where the plain value holds ${plain_after} (${op})`;
		}
		const changed = deep(plain, stamps) !== plain_before ? 1 : 0;
		if (published !== changed) {
			return `the state published ${String(published)} time(s) for a write that ${changed ? 'changed' : 'did not change'} a plain value (${op})`;
		}
	}
	return null;
}

const beside_arg: fc.Arbitrary<Arg> = fc.oneof(
	{ weight: 4, arbitrary: prim.map((v) => ({ t: 'prim', v }) as const) },
	{ weight: 2, arbitrary: fc.constant({ t: 'plain' } as const) },
	{ weight: 1, arbitrary: fc.constant({ t: 'again' } as const) },
	{
		weight: 2,
		arbitrary: fc
			.constantFrom<Pure>('first', 'true', 'zero')
			.map((returns) => ({ t: 'pure', returns }) as const)
	},
	{ weight: 2, arbitrary: fc.constantFrom(...KINDS).map((at) => ({ t: 'read', at }) as const) },
	{ weight: 1, arbitrary: fc.constantFrom(...KINDS).map((at) => ({ t: 'nest', at }) as const) }
);

const beside_op: fc.Arbitrary<Op> = fc.oneof(
	{
		weight: 6,
		arbitrary: kind.chain((at) =>
			fc.record({
				t: fc.constant('call' as const),
				at: fc.constant(at),
				method: fc.constantFrom(...METHODS[at]!),
				args: fc.array(beside_arg, { maxLength: 3 })
			})
		)
	},
	{
		weight: 3,
		arbitrary: kind.chain((at) =>
			fc.record({
				t: fc.constant('write' as const),
				at: fc.constant(at),
				key: fc.constantFrom(...WRITE_KEYS[at]!),
				arg: beside_arg
			})
		)
	},
	{
		weight: 1,
		arbitrary: kind.chain((at) =>
			fc.record({
				t: fc.constant('delete' as const),
				at: fc.constant(at),
				key: fc.constantFrom(...WRITE_KEYS[at]!)
			})
		)
	},
	{
		weight: 1,
		arbitrary: kind
			.filter((at) => GETTERS[at]!.length > 0)
			.chain((at) =>
				fc.record({
					t: fc.constant('get' as const),
					at: fc.constant(at),
					key: fc.constantFrom(...GETTERS[at]!)
				})
			)
	},
	{
		weight: 1,
		arbitrary: fc.record({
			t: fc.constant('look' as const),
			at: kind,
			how: fc.constantFrom<Look>('describe', 'spread', 'values')
		})
	}
);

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

	it('every operation does to the state what it does to a plain copy, and publishes exactly when the copy changed', async () => {
		await fc.assert(
			fc.asyncProperty(fc.array(beside_op, { minLength: 1, maxLength: 6 }), async (ops) => {
				const why = await run_beside(ops);
				if (why) throw new Error(why);
			}),
			{ ...sim_params({ runs: 600, seed: 20261220 }) }
		);
	});

	it('every method and every write, with fixed arguments, does to the state what it does to a plain copy', async () => {
		const patterns: Arg[][] = [
			[],
			[{ t: 'plain' }, { t: 'again' }],
			[{ t: 'prim', v: 1 }],
			[{ t: 'prim', v: NaN }],
			[{ t: 'prim', v: -0 }],
			[{ t: 'prim', v: 'b' }],
			[{ t: 'pure', returns: 'first' }],
			[{ t: 'pure', returns: 'zero' }],
			[
				{ t: 'prim', v: 0 },
				{ t: 'prim', v: 1 }
			],
			[
				{ t: 'prim', v: 'c' },
				{ t: 'prim', v: NaN }
			]
		];
		const broken: string[] = [];
		for (const at of KINDS) {
			patterns.push([{ t: 'read', at }], [{ t: 'nest', at }]);
			for (const method of METHODS[at]!) {
				for (const args of patterns) {
					const why = await run_beside([
						{ t: 'call', at, method, args },
						{ t: 'call', at, method, args }
					]);
					if (why) broken.push(why);
				}
			}
			for (const key of WRITE_KEYS[at]!) {
				for (const args of patterns) {
					const arg = args[0] ?? { t: 'prim', v: undefined };
					const why = await run_beside([
						{ t: 'write', at, key, arg },
						{ t: 'write', at, key, arg },
						{ t: 'delete', at, key }
					]);
					if (why) broken.push(why);
				}
			}
			patterns.length -= 2;
		}
		expect(broken).toEqual([]);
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
			[{ t: 'plain' }, { t: 'again' }],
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
		const written: Arg[] = [
			{ t: 'plain' },
			{ t: 'prim', v: 'b' },
			{ t: 'prim', v: 2n },
			{ t: 'read', at: 'o' },
			{ t: 'valueof' }
		];
		for (const at of KINDS) {
			for (const key of GETTERS[at]!) {
				const why = run([
					{ t: 'get', at, key },
					{ t: 'look', at, how: 'describe' }
				]);
				if (why) broken.push(why);
			}
			for (const key of WRITE_KEYS[at]!) {
				for (const arg of written) {
					const why = run([
						{ t: 'write', at, key, arg },
						...(at === 'r' ? METHODS.r! : []).map((method): Op => ({
							t: 'call',
							at,
							method,
							args: [{ t: 'prim', v: 'a' }]
						}))
					]);
					if (why) broken.push(why);
				}
			}
			for (const method of METHODS[at]!) {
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
