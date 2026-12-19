/**
 * EXPERIMENTAL — cross-fragment shared state: the Svelte-native cross-BUILD primitive.
 *
 * `new SharedState(name, initial)` in a tiny CONTRACT package every team depends on; each build
 * compiles its own copy of the class, but all copies meet at ONE page-global store keyed by
 * `Symbol.for` (same key in every realm/build). Reads are `.current` (the Svelte convention —
 * MediaQuery/Spring), reactive via `createSubscriber`; nested writes (`cart.current.items.push`)
 * publish through a mutation proxy. No subscriptions, no callbacks, no server involved: one
 * page, one value, every island of every team re-renders on write.
 *
 * Cross-language: any server can SEED the opening value by printing
 * `<script type="application/json" data-og-shared="<name>">{…}</script>`, and any vanilla JS on
 * the page can join via `globalThis.ogygia.shared(name)` → { get, set, subscribe }.
 */
import { tasks } from '@ogygia/machine';
import { createSubscriber } from 'svelte/reactivity';
import { parse, stringify } from 'devalue';
import { OgygiaError } from './messages.ts';
import { OG_SHARED } from '@ogygia/core/internal/instruments';

interface Entry {
	value: unknown;
	version: number;
}
interface Store {
	map: Map<string, Entry>;
	target: EventTarget;
}

// (island-side: no machine here, so not a `slot()`: the page's one store, by name)
const STORE_KEY = Symbol.for('ogygia.shared');

function page_store(): Store {
	const g = globalThis as Record<PropertyKey, unknown>;
	if (!g[STORE_KEY]) g[STORE_KEY] = { map: new Map(), target: new EventTarget() } satisfies Store;
	return g[STORE_KEY] as Store;
}

/** Read a server-printed seed: `<script type="application/json" data-og-shared="<name>">`. */
function read_seed(name: string): unknown {
	if (typeof document === 'undefined') return undefined;
	const el = document.querySelector(
		`script[type="application/json"][${OG_SHARED}=${JSON.stringify(name)}]`
	);
	if (!el?.textContent) return undefined;
	try {
		return JSON.parse(el.textContent);
		// oxlint-disable-next-line ogygia/no-silent-failures -- not a state this server wrote (it writes JSON): read as none, as a missing one is
	} catch {
		return undefined;
	}
}

/** THE MEMBRANE: only inert data enters the page store — the two builds' svelte runtimes must
 *  never see each other's live values. A devalue ROUND-TRIP is the membrane on purpose:
 *  devalue-representable is ogygia's definition of "can cross a boundary" (props sidecars, page
 *  seeds, transport — one vocabulary), so a value that passes here is also seedable/serializable
 *  everywhere else. A reactive proxy degrades to a plain snapshot (safe — and what you meant);
 *  functions, class instances, and DOM nodes THROW here, loudly, at the write site — with
 *  devalue's path detail — never weirdly at a distance inside another team's render. */
function snapshot<T>(name: string, value: T): T {
	try {
		return parse(stringify(value)) as T;
	} catch (e) {
		throw new OgygiaError('shared_state_not_plain', {
			name,
			reason: e instanceof Error ? e.message : String(e)
		});
	}
}

type Method = (this: unknown, ...args: unknown[]) => unknown;
type Native<A extends unknown[] = unknown[], R = unknown> = (this: object, ...args: A) => R;
interface Step {
	done?: unknown;
	value?: unknown;
}

function intrinsic<F>(owner: object, key: PropertyKey): F {
	return Reflect.get(owner, key) as F;
}

function accessor<F>(owner: object, key: PropertyKey): F {
	return Reflect.getOwnPropertyDescriptor(owner, key)!.get as F;
}

function next_of(kind: new () => object, iterate: Native<[], object>): Native<[], Step> {
	return intrinsic(Reflect.getPrototypeOf(iterate.call(new kind()))!, 'next');
}

const map_get = intrinsic<Native<[unknown]>>(Map.prototype, 'get');
const map_has = intrinsic<Native<[unknown], boolean>>(Map.prototype, 'has');
const map_set = intrinsic<Native<[unknown, unknown]>>(Map.prototype, 'set');
const map_delete = intrinsic<Native<[unknown], boolean>>(Map.prototype, 'delete');
const map_clear = intrinsic<Native<[]>>(Map.prototype, 'clear');
const map_size = accessor<Native<[], number>>(Map.prototype, 'size');
const map_entries = intrinsic<Native<[], object>>(Map.prototype, 'entries');
const map_next = next_of(Map, map_entries);
const MAP_UPSERTS = typeof Reflect.get(Map.prototype, 'getOrInsertComputed') === 'function';
const set_has = intrinsic<Native<[unknown], boolean>>(Set.prototype, 'has');
const set_add = intrinsic<Native<[unknown]>>(Set.prototype, 'add');
const set_delete = intrinsic<Native<[unknown], boolean>>(Set.prototype, 'delete');
const set_clear = intrinsic<Native<[]>>(Set.prototype, 'clear');
const set_size = accessor<Native<[], number>>(Set.prototype, 'size');
const set_values = intrinsic<Native<[], object>>(Set.prototype, 'values');
const set_next = next_of(Set, set_values);
const date_get_time = intrinsic<Native<[], number>>(Date.prototype, 'getTime');
const regexp_to_string = intrinsic<Native<[], string>>(RegExp.prototype, 'toString');
const regexp_source = accessor<Native<[], string>>(RegExp.prototype, 'source');

function own_methods(proto: object): ReadonlyMap<PropertyKey, Method> {
	const methods = new Map<PropertyKey, Method>();
	for (const key of Reflect.ownKeys(proto)) {
		const value = Reflect.getOwnPropertyDescriptor(proto, key)!.value as unknown;
		if (key !== 'constructor' && typeof value === 'function') methods.set(key, value as Method);
	}
	return methods;
}

const DATE_CALLS = own_methods(Date.prototype);
const REGEXP_CALLS = own_methods(RegExp.prototype);
const DONE = Symbol('done');

function fail(kind: ErrorConstructor, message: string): never {
	throw new kind(message);
}

function callable(fn: unknown): Method {
	return typeof fn === 'function'
		? (fn as Method)
		: fail(TypeError, 'The callback is not a function');
}

function publish_once_per_microtask(name: string): () => void {
	let queued = false;
	return () => {
		if (queued) return;
		queued = true;
		tasks.micro(() => {
			queued = false;
			const store = page_store();
			store.map.get(name)!.version++;
			store.target.dispatchEvent(new CustomEvent('og:shared', { detail: name }));
		});
	};
}

function is_regexp(v: object): boolean {
	try {
		regexp_source.call(v);
		return true;
		// oxlint-disable-next-line ogygia/no-silent-failures -- the getter throws exactly when v is no RegExp: the throw is the answer
	} catch {
		return false;
	}
}

function leaf_state(t: object): unknown {
	return t instanceof Date
		? date_get_time.call(t)
		: `${String((t as RegExp).lastIndex)}/${regexp_to_string.call(t)}`;
}

type Insert = (m: StateMembrane, t: unknown[], proxy: unknown, args: unknown[]) => unknown;

function put(t: object, k: number, v: unknown): void {
	Reflect.defineProperty(t, k, { value: v, writable: true, enumerable: true, configurable: true });
}

function move(t: unknown[], from: number, to: number): void {
	if (Object.hasOwn(t, from)) put(t, to, t[from]);
	else Reflect.deleteProperty(t, to);
}

function integer(v: unknown): number {
	const n = +(v as number);
	return n !== n ? 0 : Math.trunc(n);
}

function index(v: unknown, len: number): number {
	const rel = integer(v);
	return rel < 0 ? Math.max(len + rel, 0) : Math.min(rel, len);
}

function admit_all(m: StateMembrane, args: unknown[], from: number): unknown[] {
	const out: unknown[] = [];
	for (let i = from; i < args.length; i++) put(out, i - from, m.admit(args[i]));
	return out;
}

function splice(m: StateMembrane, t: unknown[], at: number, removing: number, items: unknown[]) {
	const len = t.length;
	const n = items.length;
	if (n < removing) for (let k = at; k < len - removing; k++) move(t, k + removing, k + n);
	else if (n > removing)
		for (let k = len - removing; k > at; k--) move(t, k + removing - 1, k + n - 1);
	for (let i = 0; i < n; i++) put(t, at + i, items[i]);
	Reflect.defineProperty(t, 'length', { value: len - removing + n });
	m.publish();
}

const ARRAY_INSERTS: ReadonlyMap<PropertyKey, Insert> = new Map<PropertyKey, Insert>([
	[
		'push',
		(m, t, _, args) => {
			const items = admit_all(m, args, 0);
			if (items.length > 0) splice(m, t, t.length, 0, items);
			return t.length;
		}
	],
	[
		'unshift',
		(m, t, _, args) => {
			const items = admit_all(m, args, 0);
			if (items.length > 0) splice(m, t, 0, 0, items);
			return t.length;
		}
	],
	[
		'splice',
		(m, t, _, args) => {
			const len = t.length;
			const at = args.length > 0 ? index(args[0], len) : 0;
			const removing =
				args.length < 2
					? args.length === 0
						? 0
						: len - at
					: Math.min(Math.max(integer(args[1]), 0), len - at);
			const items = admit_all(m, args, 2);
			const removed: unknown[] = [];
			for (let i = 0; i < removing; i++) {
				if (Object.hasOwn(t, at + i)) put(removed, i, m.wrap(t[at + i]));
			}
			Reflect.defineProperty(removed, 'length', { value: removing });
			if (removing > 0 || items.length > 0) splice(m, t, at, removing, items);
			return removed;
		}
	],
	[
		'fill',
		(m, t, proxy, args) => {
			const value = m.admit(args[0]);
			const len = t.length;
			const from = index(args[1], len);
			const to = args[2] === undefined ? len : index(args[2], len);
			let changed = false;
			for (let k = from; k < to; k++) {
				if (!Object.hasOwn(t, k) || !Object.is(t[k], value)) changed = true;
				put(t, k, value);
			}
			if (changed) m.publish();
			return proxy;
		}
	]
]);

function same(own: PropertyDescriptor | undefined, d: PropertyDescriptor): boolean {
	if (own === undefined || !Object.hasOwn(own, 'value')) return false;
	if (Object.hasOwn(d, 'value') && !Object.is(own.value, d.value)) return false;
	return (
		(d.writable === undefined || d.writable === own.writable) &&
		(d.enumerable === undefined || d.enumerable === own.enumerable) &&
		(d.configurable === undefined || d.configurable === own.configurable)
	);
}

class StateMembrane {
	#name: string;
	#publish: () => void;
	#target_of_proxy = new WeakMap<object, object>();
	#proxy_of_target = new WeakMap<object, object>();
	#map: ProxyHandler<object> | undefined;
	#set: ProxyHandler<object> | undefined;

	constructor(name: string, publish: () => void) {
		this.#name = name;
		this.#publish = publish;
	}

	#writes: ProxyHandler<object> = {
		defineProperty: (t, p, d) => {
			const own = Reflect.getOwnPropertyDescriptor(t, p);
			const admitted = this.#admit_descriptor(p, d, own);
			const ok = Reflect.defineProperty(t, p, admitted);
			if (ok && !same(own, admitted)) this.#publish();
			return ok;
		},
		setPrototypeOf: (t, proto) => {
			if (proto === Reflect.getPrototypeOf(t)) return true;
			throw this.#not_plain("Cannot change a value's prototype");
		},
		preventExtensions: () => {
			throw this.#not_plain('Cannot freeze, seal or make a value non-extensible');
		},
		getOwnPropertyDescriptor: (t, p) => {
			const d = Reflect.getOwnPropertyDescriptor(t, p);
			if (d && 'value' in d) d.value = this.wrap(d.value);
			return d;
		}
	};

	#plain: ProxyHandler<object> = {
		...this.#writes,
		get: (t, p, proxy) => {
			const v = Reflect.get(t, p);
			if (typeof v !== 'function') return this.#own(t, p, v);
			const insert = Array.isArray(t) ? ARRAY_INSERTS.get(p) : undefined;
			return insert ? (...args: unknown[]) => insert(this, t as unknown[], proxy, args) : v;
		},
		deleteProperty: (t, p) => {
			if (!Object.hasOwn(t, p)) return true;
			const ok = Reflect.deleteProperty(t, p);
			if (ok) this.#publish();
			return ok;
		}
	};

	#keyed_handler(
		methods: ReadonlyMap<PropertyKey, Method>,
		size: Native<[], number>
	): ProxyHandler<object> {
		return {
			...this.#writes,
			get: (t, p, proxy) => {
				if (Object.hasOwn(t, p)) return this.#own(t, p, Reflect.get(t, p));
				if (p === 'size') return size.call(t);
				return methods.get(p) ?? Reflect.get(t, p, proxy);
			}
		};
	}

	#leaf_handler(calls: ReadonlyMap<PropertyKey, Method>): ProxyHandler<object> {
		return {
			...this.#writes,
			get: (t, p, proxy) => {
				const v = Reflect.get(t, p);
				if (typeof v !== 'function') return this.#own(t, p, v);
				const call = calls.get(p);
				return call ? this.#leaf(t, call, proxy) : v;
			}
		};
	}

	#date = this.#leaf_handler(DATE_CALLS);
	#regexp = this.#leaf_handler(REGEXP_CALLS);

	#own(t: object, p: PropertyKey, v: unknown): unknown {
		if (v === null || typeof v !== 'object' || !Object.hasOwn(t, p)) return v;
		return this.wrap(v);
	}

	#leaf(t: object, m: Method, proxy: unknown): (...args: unknown[]) => unknown {
		return (...args) => {
			if (args.length > 0 && m === REGEXP_CALLS.get('compile')) args[0] = this.#pattern(args[0]);
			const before = leaf_state(t);
			const r = Reflect.apply(m, t, args);
			if (!Object.is(leaf_state(t), before)) this.#publish();
			return r === t ? proxy : r;
		};
	}

	#pattern(arg: unknown): unknown {
		const t = typeof arg === 'object' && arg !== null ? this.#target_of_proxy.get(arg) : undefined;
		return t !== undefined && is_regexp(t) ? t : arg;
	}

	#not_plain(reason: string): Error {
		return new OgygiaError('shared_state_not_plain', { name: this.#name, reason });
	}

	publish(): void {
		this.#publish();
	}

	target(self: unknown): object {
		const t =
			typeof self === 'object' && self !== null ? this.#target_of_proxy.get(self) : undefined;
		return t ?? fail(TypeError, 'A method of a value in shared state was called on another value');
	}

	unwrap(value: unknown): unknown {
		if (value === null || typeof value !== 'object') return value;
		return this.#target_of_proxy.get(value) ?? value;
	}

	admit(value: unknown): unknown {
		if (typeof value === 'object') {
			if (value === null) return value;
			return this.#target_of_proxy.get(value) ?? snapshot(this.#name, value);
		}
		if (typeof value === 'function' || typeof value === 'symbol')
			return snapshot(this.#name, value);
		return value;
	}

	#admit_descriptor(
		p: PropertyKey,
		d: PropertyDescriptor,
		own: PropertyDescriptor | undefined
	): PropertyDescriptor {
		if (typeof p === 'symbol') throw this.#not_plain(`Cannot use a symbol as a key (${String(p)})`);
		if ('get' in d || 'set' in d) {
			throw this.#not_plain(`Cannot define a getter or setter (property: ${p})`);
		}
		if (!(d.writable ?? own?.writable ?? false)) {
			throw this.#not_plain(`Cannot define a read-only property (property: ${p})`);
		}
		if (!(d.configurable ?? own?.configurable ?? false) && own?.configurable !== false) {
			throw this.#not_plain(`Cannot define a non-configurable property (property: ${p})`);
		}
		if ('value' in d) d.value = this.admit(d.value);
		return d;
	}

	#handler(value: object): ProxyHandler<object> {
		if (value instanceof Map)
			return (this.#map ??= this.#keyed_handler(map_methods(this), map_size));
		if (value instanceof Set)
			return (this.#set ??= this.#keyed_handler(set_methods(this), set_size));
		if (value instanceof Date) return this.#date;
		if (value instanceof RegExp) return this.#regexp;
		return this.#plain;
	}

	wrap(value: unknown): unknown {
		if (value === null || typeof value !== 'object') return value;
		const made = this.#proxy_of_target.get(value);
		if (made) return made;
		const proxy = new Proxy(value, this.#handler(value));
		this.#proxy_of_target.set(value, proxy);
		this.#target_of_proxy.set(proxy, value);
		return proxy;
	}
}

function* handed_entries(
	m: StateMembrane,
	it: object,
	pick: 'keys' | 'values' | 'entries'
): Generator<unknown, undefined> {
	for (let r = map_next.call(it); !r.done; r = map_next.call(it)) {
		const pair = r.value as unknown[];
		if (pick === 'keys') yield m.wrap(pair[0]);
		else if (pick === 'values') yield m.wrap(pair[1]);
		else yield [m.wrap(pair[0]), m.wrap(pair[1])];
	}
}

function* handed_members(
	m: StateMembrane,
	it: object,
	pairs: boolean
): Generator<unknown, undefined> {
	for (let r = set_next.call(it); !r.done; r = set_next.call(it)) {
		const member = m.wrap(r.value);
		yield pairs ? [member, member] : member;
	}
}

function members(m: StateMembrane, t: object): Set<unknown> {
	const out = new Set<unknown>();
	const it = set_values.call(t);
	for (let r = set_next.call(it); !r.done; r = set_next.call(it)) out.add(m.wrap(r.value));
	return out;
}

function map_methods(m: StateMembrane): ReadonlyMap<PropertyKey, Method> {
	const items = (pick: 'keys' | 'values' | 'entries'): Method =>
		function (this: unknown) {
			return handed_entries(m, map_entries.call(m.target(this)), pick);
		};
	const methods = new Map<PropertyKey, Method>([
		[
			'get',
			function (this: unknown, k: unknown) {
				return m.wrap(map_get.call(m.target(this), m.unwrap(k)));
			}
		],
		[
			'has',
			function (this: unknown, k: unknown) {
				return map_has.call(m.target(this), m.unwrap(k));
			}
		],
		[
			'set',
			function (this: unknown, k: unknown, v: unknown) {
				const t = m.target(this);
				const key = m.admit(k);
				const value = m.admit(v);
				if (map_has.call(t, key) && Object.is(map_get.call(t, key), value)) return this;
				map_set.call(t, key, value);
				m.publish();
				return this;
			}
		],
		[
			'delete',
			function (this: unknown, k: unknown) {
				const removed = map_delete.call(m.target(this), m.unwrap(k));
				if (removed) m.publish();
				return removed;
			}
		],
		[
			'clear',
			function (this: unknown) {
				const t = m.target(this);
				if (map_size.call(t) === 0) return;
				map_clear.call(t);
				m.publish();
			}
		],
		[
			'forEach',
			function (this: unknown, fn: unknown, self: unknown) {
				const it = map_entries.call(m.target(this));
				const call = callable(fn);
				for (let r = map_next.call(it); !r.done; r = map_next.call(it)) {
					const pair = r.value as unknown[];
					Reflect.apply(call, self, [m.wrap(pair[1]), m.wrap(pair[0]), this]);
				}
			}
		],
		['keys', items('keys')],
		['values', items('values')],
		['entries', items('entries')],
		[Symbol.iterator, items('entries')]
	]);
	if (MAP_UPSERTS) {
		methods.set('getOrInsert', function (this: unknown, k: unknown, v: unknown) {
			const t = m.target(this);
			const key = m.admit(k);
			if (map_has.call(t, key)) return m.wrap(map_get.call(t, key));
			const value = m.admit(v);
			map_set.call(t, key, value);
			m.publish();
			return m.wrap(value);
		});
		methods.set('getOrInsertComputed', function (this: unknown, k: unknown, fn: unknown) {
			const t = m.target(this);
			const call = callable(fn);
			const admitted = m.admit(k);
			const key = admitted === 0 ? 0 : admitted;
			if (map_has.call(t, key)) return m.wrap(map_get.call(t, key));
			const value = m.admit(Reflect.apply(call, undefined, [m.wrap(key)]));
			map_set.call(t, key, value);
			m.publish();
			return m.wrap(value);
		});
	}
	return methods;
}

interface SetLike {
	other: object;
	size: number;
	has: Method;
	keys: Method;
}

function set_like(other: unknown): SetLike {
	if (other === null || (typeof other !== 'object' && typeof other !== 'function')) {
		fail(TypeError, 'A Set method takes a set-like: an object with size, has and keys');
	}
	const o = other as { size: unknown; has: unknown; keys: unknown };
	const n = +(o.size as number);
	if (Number.isNaN(n)) fail(TypeError, "A set-like's size must be a number");
	const size = Math.trunc(n);
	if (size < 0) fail(RangeError, "A set-like's size must not be negative");
	const has = o.has;
	if (typeof has !== 'function') fail(TypeError, "A set-like's has must be a function");
	const keys = o.keys;
	if (typeof keys !== 'function') fail(TypeError, "A set-like's keys must be a function");
	return { other, size, has: has as Method, keys: keys as Method };
}

function in_other(rec: SetLike, member: unknown): boolean {
	return Boolean(Reflect.apply(rec.has, rec.other, [member]));
}

interface Keys {
	it: object;
	next: Method;
}

function open_keys(rec: SetLike): Keys {
	const it: unknown = Reflect.apply(rec.keys, rec.other, []);
	if (it === null || typeof it !== 'object')
		fail(TypeError, "A set-like's keys() must return an iterator");
	return { it, next: (it as { next: Method }).next };
}

function step(keys: Keys): unknown {
	const r: unknown = Reflect.apply(keys.next, keys.it, []);
	if (r === null || typeof r !== 'object') fail(TypeError, 'An iterator result must be an object');
	if ((r as Step).done) return DONE;
	const v = (r as Step).value;
	return v === 0 ? 0 : v;
}

function close(keys: Keys): void {
	const ret = (keys.it as { return?: unknown }).return;
	if (ret === undefined || ret === null) return;
	const r: unknown = Reflect.apply(ret as Method, keys.it, []);
	if (r === null || typeof r !== 'object') fail(TypeError, 'An iterator result must be an object');
}

function set_methods(m: StateMembrane): ReadonlyMap<PropertyKey, Method> {
	const items = (pairs: boolean): Method =>
		function (this: unknown) {
			return handed_members(m, set_values.call(m.target(this)), pairs);
		};
	return new Map<PropertyKey, Method>([
		[
			'has',
			function (this: unknown, v: unknown) {
				return set_has.call(m.target(this), m.unwrap(v));
			}
		],
		[
			'add',
			function (this: unknown, v: unknown) {
				const t = m.target(this);
				const value = m.admit(v);
				if (set_has.call(t, value)) return this;
				set_add.call(t, value);
				m.publish();
				return this;
			}
		],
		[
			'delete',
			function (this: unknown, v: unknown) {
				const removed = set_delete.call(m.target(this), m.unwrap(v));
				if (removed) m.publish();
				return removed;
			}
		],
		[
			'clear',
			function (this: unknown) {
				const t = m.target(this);
				if (set_size.call(t) === 0) return;
				set_clear.call(t);
				m.publish();
			}
		],
		[
			'forEach',
			function (this: unknown, fn: unknown, self: unknown) {
				const it = set_values.call(m.target(this));
				const call = callable(fn);
				for (let r = set_next.call(it); !r.done; r = set_next.call(it)) {
					const member = m.wrap(r.value);
					Reflect.apply(call, self, [member, member, this]);
				}
			}
		],
		['values', items(false)],
		['keys', items(false)],
		['entries', items(true)],
		[Symbol.iterator, items(false)],
		[
			'union',
			function (this: unknown, other: unknown) {
				const t = m.target(this);
				const keys = open_keys(set_like(other));
				const out = members(m, t);
				for (let v = step(keys); v !== DONE; v = step(keys)) out.add(v);
				return out;
			}
		],
		[
			'intersection',
			function (this: unknown, other: unknown) {
				const t = m.target(this);
				const rec = set_like(other);
				const out = new Set<unknown>();
				if (set_size.call(t) <= rec.size) {
					const it = set_values.call(t);
					for (let r = set_next.call(it); !r.done; r = set_next.call(it)) {
						const member = m.wrap(r.value);
						if (in_other(rec, member)) out.add(member);
					}
					return out;
				}
				const keys = open_keys(rec);
				for (let v = step(keys); v !== DONE; v = step(keys)) {
					if (set_has.call(t, m.unwrap(v))) out.add(v);
				}
				return out;
			}
		],
		[
			'difference',
			function (this: unknown, other: unknown) {
				const t = m.target(this);
				const rec = set_like(other);
				const out = members(m, t);
				if (set_size.call(t) <= rec.size) {
					for (const member of out) if (in_other(rec, member)) out.delete(member);
					return out;
				}
				const keys = open_keys(rec);
				for (let v = step(keys); v !== DONE; v = step(keys)) out.delete(v);
				return out;
			}
		],
		[
			'symmetricDifference',
			function (this: unknown, other: unknown) {
				const t = m.target(this);
				const keys = open_keys(set_like(other));
				const out = members(m, t);
				for (let v = step(keys); v !== DONE; v = step(keys)) {
					if (set_has.call(t, m.unwrap(v))) out.delete(v);
					else out.add(v);
				}
				return out;
			}
		],
		[
			'isSubsetOf',
			function (this: unknown, other: unknown) {
				const t = m.target(this);
				const rec = set_like(other);
				if (set_size.call(t) > rec.size) return false;
				const it = set_values.call(t);
				for (let r = set_next.call(it); !r.done; r = set_next.call(it)) {
					if (!in_other(rec, m.wrap(r.value))) return false;
				}
				return true;
			}
		],
		[
			'isSupersetOf',
			function (this: unknown, other: unknown) {
				const t = m.target(this);
				const rec = set_like(other);
				if (set_size.call(t) < rec.size) return false;
				const keys = open_keys(rec);
				for (let v = step(keys); v !== DONE; v = step(keys)) {
					if (!set_has.call(t, m.unwrap(v))) {
						close(keys);
						return false;
					}
				}
				return true;
			}
		],
		[
			'isDisjointFrom',
			function (this: unknown, other: unknown) {
				const t = m.target(this);
				const rec = set_like(other);
				if (set_size.call(t) <= rec.size) {
					const it = set_values.call(t);
					for (let r = set_next.call(it); !r.done; r = set_next.call(it)) {
						if (in_other(rec, m.wrap(r.value))) return false;
					}
					return true;
				}
				const keys = open_keys(rec);
				for (let v = step(keys); v !== DONE; v = step(keys)) {
					if (set_has.call(t, m.unwrap(v))) {
						close(keys);
						return false;
					}
				}
				return true;
			}
		]
	]);
}

/**
 * One page-wide value that islands from separate builds share. Every build's copy of the class
 * meets at one page store under the same name. Read and write `.current`; values must be plain
 * data (devalue-serializable). A server can seed the opening value with
 * `<script type="application/json" data-og-shared="<name>">`, and plain scripts can join through
 * `globalThis.ogygia.shared(name)`.
 *
 * @example
 * ```ts
 * import { SharedState } from '@ogygia/federation/shared';
 * export const cart = new SharedState('cart', { items: [] as string[] });
 * ```
 */
export class SharedState<T extends object> {
	#name: string;
	#subscribe: () => void;
	#publish: () => void;
	#membrane: StateMembrane;

	constructor(name: string, initial: T) {
		this.#name = name;
		this.#publish = publish_once_per_microtask(name);
		this.#membrane = new StateMembrane(name, this.#publish);
		const store = page_store();
		if (!store.map.has(name)) {
			// first build to touch the name creates the entry; a server-printed seed wins over
			// the contract's default (the opening value is the SERVING page's truth). Both enter
			// through the membrane — the store never holds anything alive.
			const seed = read_seed(name);
			store.map.set(name, {
				value: seed !== undefined ? seed : snapshot(name, initial),
				version: 0
			});
		}
		this.#subscribe = createSubscriber((update) => {
			const on = (e: Event) => {
				if ((e as CustomEvent).detail === name) update();
			};
			// oxlint-disable-next-line ogygia/owned-effects -- the reading effect's own: its remover is handed back, and Svelte runs it when the last effect reading this goes
			store.target.addEventListener('og:shared', on);
			return () => store.target.removeEventListener('og:shared', on);
		});
	}

	/** The value — reactive wherever Svelte is watching, plain everywhere else. */
	get current(): T {
		this.#subscribe();
		return this.#membrane.wrap(page_store().map.get(this.#name)!.value) as T;
	}

	set current(v: T) {
		page_store().map.get(this.#name)!.value = snapshot(this.#name, v);
		this.#publish();
	}
}

// ── vanilla-JS door (legacy code on any host page) ────────────────────────────────────────────
interface VanillaHandle {
	get(): unknown;
	set(v: unknown): void;
	subscribe(fn: (v: unknown) => void): () => void;
}

const KEYED_WRITES = ['set', 'add', 'delete', 'clear', 'getOrInsert', 'getOrInsertComputed'];
const DATE_WRITES = Object.getOwnPropertyNames(Date.prototype).filter((key) =>
	key.startsWith('set')
);

function frozen_copy(name: string, value: unknown): unknown {
	const copy = snapshot(name, value);
	freeze(name, copy);
	return copy;
}

function freeze(name: string, v: unknown): void {
	// @why Object.freeze throws on a typed array that has elements, so binary data stays writable in the copy (test: test/shared-state.test.ts › get() of a state holding a typed array returns a copy)
	if (v === null || typeof v !== 'object' || Object.isFrozen(v) || ArrayBuffer.isView(v)) return;
	if (v instanceof RegExp) {
		shut(name, v, ['compile']);
		// @why test and exec write lastIndex, so a RegExp copy is made non-extensible, not frozen (test: test/shared-state.test.ts › a global RegExp in get() still runs test and exec)
		Object.preventExtensions(v);
		return;
	}
	if (v instanceof Map || v instanceof Set) shut(name, v, KEYED_WRITES);
	else if (v instanceof Date) shut(name, v, DATE_WRITES);
	Object.freeze(v);
	if (v instanceof Map) {
		for (const [k, x] of v) {
			freeze(name, k);
			freeze(name, x);
		}
	} else if (v instanceof Set) {
		for (const x of v) freeze(name, x);
	} else {
		for (const key of Object.keys(v)) freeze(name, (v as Record<string, unknown>)[key]);
	}
}

function shut(name: string, v: object, methods: readonly string[]): void {
	const refuse = (): never => {
		throw new TypeError(
			`Cannot change a frozen copy of shared state '${name}': write with set() instead`
		);
	};
	for (const key of methods) Object.defineProperty(v, key, { value: refuse });
}

function vanilla(name: string): VanillaHandle {
	const store = page_store();
	if (!store.map.has(name)) store.map.set(name, { value: read_seed(name), version: 0 });
	return {
		get: () => frozen_copy(name, store.map.get(name)!.value),
		set: (v) => {
			const entry = store.map.get(name)!;
			entry.value = snapshot(name, v); // same membrane as the Svelte door
			entry.version++;
			store.target.dispatchEvent(new CustomEvent('og:shared', { detail: name }));
		},
		subscribe: (fn) => {
			const on = (e: Event) => {
				if ((e as CustomEvent).detail === name) fn(frozen_copy(name, store.map.get(name)!.value));
			};
			// oxlint-disable-next-line ogygia/owned-effects -- the subscriber's own: its remover is handed back as the unsubscribe, which the caller owns
			store.target.addEventListener('og:shared', on);
			return () => store.target.removeEventListener('og:shared', on);
		}
	};
}

if (typeof globalThis !== 'undefined') {
	const g = globalThis as { ogygia?: Record<string, unknown> };
	g.ogygia ??= {};
	g.ogygia.shared ??= vanilla;
}
