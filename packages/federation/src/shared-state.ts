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

type SlotCall =
	| 'insert'
	| 'get'
	| 'has'
	| 'each'
	| 'items'
	| 'pairs'
	| 'remove'
	| 'clear'
	| 'combine'
	| 'compare'
	| 'get_or_insert'
	| 'get_or_compute';

const MAP = Map.prototype as unknown as Record<string, unknown>;
const SET = Set.prototype as unknown as Record<string, unknown>;

const INSERTS: ReadonlySet<unknown> = new Set([
	Array.prototype.push,
	Array.prototype.unshift,
	Array.prototype.splice,
	Array.prototype.fill
]);
const MAP_SET_CALLS: ReadonlyMap<unknown, SlotCall> = new Map<unknown, SlotCall>(
	(
		[
			[MAP.set, 'insert'],
			[SET.add, 'insert'],
			[MAP.get, 'get'],
			[MAP.has, 'has'],
			[SET.has, 'has'],
			[MAP.forEach, 'each'],
			[SET.forEach, 'each'],
			[MAP.keys, 'items'],
			[MAP.values, 'items'],
			[SET.values, 'items'],
			[MAP.entries, 'pairs'],
			[SET.entries, 'pairs'],
			[MAP.delete, 'remove'],
			[SET.delete, 'remove'],
			[MAP.clear, 'clear'],
			[SET.clear, 'clear'],
			[SET.union, 'combine'],
			[SET.intersection, 'combine'],
			[SET.difference, 'combine'],
			[SET.symmetricDifference, 'combine'],
			[SET.isSubsetOf, 'compare'],
			[SET.isSupersetOf, 'compare'],
			[SET.isDisjointFrom, 'compare'],
			[MAP.getOrInsert, 'get_or_insert'],
			[MAP.getOrInsertComputed, 'get_or_compute']
		] as [unknown, SlotCall][]
	).filter(([method]) => typeof method === 'function')
);
const LEAF_CALLS: ReadonlySet<unknown> = new Set(
	[Date.prototype, RegExp.prototype].flatMap((proto) =>
		Reflect.ownKeys(proto)
			.filter((key) => key !== 'constructor')
			.map((key) => Reflect.getOwnPropertyDescriptor(proto, key)!.value as unknown)
			.filter((method) => typeof method === 'function')
	)
);

type Method = (this: unknown, ...args: unknown[]) => unknown;
type Keyed = Map<unknown, unknown> | Set<unknown>;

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

function leaf_state(t: object): unknown {
	return t instanceof Date ? t.getTime() : `${String((t as RegExp).lastIndex)}/${String(t)}`;
}

class StateMembrane {
	#name: string;
	#publish: () => void;
	#target_of_proxy = new WeakMap<object, object>();
	#proxy_of_target = new WeakMap<object, object>();

	constructor(name: string, publish: () => void) {
		this.#name = name;
		this.#publish = publish;
	}

	#writes: ProxyHandler<object> = {
		defineProperty: (t, p, d) => {
			const ok = Reflect.defineProperty(t, p, this.#admit_descriptor(t, p, d));
			if (ok) this.#publish();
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
			if (typeof v === 'function') return INSERTS.has(v) ? this.#inserting(t, v, proxy) : v;
			return this.#own(t, p, v);
		},
		deleteProperty: (t, p) => {
			Reflect.deleteProperty(t, p);
			this.#publish();
			return true;
		}
	};

	#slotted: ProxyHandler<object> = {
		...this.#writes,
		get: (t, p, proxy) => {
			const v = Reflect.get(t, p);
			if (typeof v !== 'function') return this.#own(t, p, v);
			const call = MAP_SET_CALLS.get(v);
			if (call) return this.#keyed(t as Keyed, v as Method, call, proxy);
			if (LEAF_CALLS.has(v)) return this.#leaf(t, v as Method, proxy);
			return v;
		}
	};

	#own(t: object, p: PropertyKey, v: unknown): unknown {
		if (v === null || typeof v !== 'object' || !Object.hasOwn(t, p)) return v;
		return this.wrap(v);
	}

	#inserting(t: object, method: unknown, proxy: unknown): (...args: unknown[]) => unknown {
		return (...args) => {
			for (let i = 0; i < args.length; i++) args[i] = this.admit(args[i]);
			const r = (method as Method).apply(t, args);
			this.#publish();
			if (method === Array.prototype.splice) return (r as unknown[]).map((v) => this.wrap(v));
			return r === t ? proxy : r;
		};
	}

	#keyed(t: Keyed, m: Method, call: SlotCall, proxy: unknown): (...args: unknown[]) => unknown {
		switch (call) {
			case 'insert':
				return this.#inserting(t, m, proxy);
			case 'get':
				return (k) => this.wrap(m.call(t, this.#unwrap(k)));
			case 'has':
				return (k) => m.call(t, this.#unwrap(k));
			case 'each':
				return (fn, self) => {
					const f = fn as (this: unknown, v: unknown, k: unknown, o: unknown) => void;
					m.call(t, (v: unknown, k: unknown) => f.call(self, this.wrap(v), this.wrap(k), proxy));
				};
			case 'items':
				return () => this.#items(m.call(t) as Iterable<unknown>);
			case 'pairs':
				return () => this.#pairs(m.call(t) as Iterable<[unknown, unknown]>);
			case 'remove':
				return (k) => {
					const removed = m.call(t, this.#unwrap(k));
					if (removed) this.#publish();
					return removed;
				};
			case 'clear':
				return () => {
					if (t.size === 0) return;
					m.call(t);
					this.#publish();
				};
			case 'combine':
				return (other) => this.#combine(t, m, other);
			case 'compare':
				return (other) => m.call(t, this.#set_arg(other, []));
			case 'get_or_insert':
				return (k, v) => this.#upsert(t, () => m.call(t, this.admit(k), this.admit(v)));
			case 'get_or_compute':
				return (k, fn) =>
					this.#upsert(t, () =>
						m.call(t, this.admit(k), (key: unknown) =>
							this.admit((fn as (key: unknown) => unknown)(this.wrap(key)))
						)
					);
		}
	}

	#upsert(t: Keyed, run: () => unknown): unknown {
		const size = t.size;
		const r = run();
		if (t.size !== size) this.#publish();
		return this.wrap(r);
	}

	#set_arg(other: unknown, sources: Keyed[]): unknown {
		const target = this.#target_of_proxy.get(other as object);
		if (target) {
			sources.push(target as Keyed);
			return target;
		}
		if (!(other instanceof Set)) return other;
		const unwrapped = new Set<unknown>();
		sources.push(unwrapped);
		return new Set(
			Array.from(other as Set<unknown>, (v) => {
				const raw = this.#unwrap(v);
				if (raw !== v) unwrapped.add(raw);
				return raw;
			})
		);
	}

	#combine(t: Keyed, m: Method, other: unknown): Set<unknown> {
		const sources: Keyed[] = [t];
		const result = m.call(t, this.#set_arg(other, sources)) as Set<unknown>;
		const out = new Set<unknown>();
		for (const v of result) out.add(sources.some((s) => s.has(v)) ? this.wrap(v) : v);
		return out;
	}

	#leaf(t: object, m: Method, proxy: unknown): (...args: unknown[]) => unknown {
		return (...args) => {
			for (let i = 0; i < args.length; i++) args[i] = this.#unwrap(args[i]);
			const before = leaf_state(t);
			const r = m.apply(t, args);
			if (!Object.is(leaf_state(t), before)) this.#publish();
			return r === t ? proxy : r;
		};
	}

	*#items(source: Iterable<unknown>): Generator<unknown, undefined> {
		for (const v of source) yield this.wrap(v);
	}

	*#pairs(source: Iterable<[unknown, unknown]>): Generator<[unknown, unknown], undefined> {
		for (const [k, v] of source) yield [this.wrap(k), this.wrap(v)];
	}

	#not_plain(reason: string): Error {
		return new OgygiaError('shared_state_not_plain', { name: this.#name, reason });
	}

	#unwrap(value: unknown): unknown {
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

	#admit_descriptor(t: object, p: PropertyKey, d: PropertyDescriptor): PropertyDescriptor {
		if (typeof p === 'symbol') throw this.#not_plain(`Cannot use a symbol as a key (${String(p)})`);
		if ('get' in d || 'set' in d) {
			throw this.#not_plain(`Cannot define a getter or setter (property: ${p})`);
		}
		const own = Reflect.getOwnPropertyDescriptor(t, p);
		if (!(d.writable ?? own?.writable ?? false)) {
			throw this.#not_plain(`Cannot define a read-only property (property: ${p})`);
		}
		if (!(d.configurable ?? own?.configurable ?? false) && own?.configurable !== false) {
			throw this.#not_plain(`Cannot define a non-configurable property (property: ${p})`);
		}
		if ('value' in d) d.value = this.admit(d.value);
		return d;
	}

	wrap(value: unknown): unknown {
		if (value === null || typeof value !== 'object') return value;
		const made = this.#proxy_of_target.get(value);
		if (made) return made;
		const slotted =
			value instanceof Map ||
			value instanceof Set ||
			value instanceof Date ||
			value instanceof RegExp;
		const proxy = new Proxy(value, slotted ? this.#slotted : this.#plain);
		this.#proxy_of_target.set(value, proxy);
		this.#target_of_proxy.set(proxy, value);
		return proxy;
	}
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

/** A deep-frozen plain copy of the state's value: what the vanilla door hands out. */
function frozen_copy(name: string, value: unknown): unknown {
	const copy = snapshot(name, value);
	freeze(name, copy);
	return copy;
}

function freeze(name: string, v: unknown): void {
	// @why Object.freeze throws on a typed array that has elements, so binary data stays writable in the copy (test: test/shared-state.test.ts › get() of a state holding a typed array returns a copy)
	if (v === null || typeof v !== 'object' || Object.isFrozen(v) || ArrayBuffer.isView(v)) return;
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
