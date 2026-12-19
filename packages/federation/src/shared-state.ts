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

/* oxlint-disable typescript/unbound-method -- identities to compare a looked-up method against, never called unbound */
const INSERTS: ReadonlySet<unknown> = new Set([
	Map.prototype.set,
	Set.prototype.add,
	Array.prototype.push,
	Array.prototype.unshift,
	Array.prototype.splice,
	Array.prototype.fill
]);
/* oxlint-enable typescript/unbound-method */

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
	#publish_queued = false;
	/** The key this state's proxies answer with their target: a value moved within stays itself. */
	#own = Symbol('ogygia.shared.target');

	/** The traps every proxy shares: each way a value enters an object (a property set, a define,
	 *  an array method's writes) arrives at `defineProperty`, and a prototype change at
	 *  `setPrototypeOf`. Both admit through the membrane before anything changes. */
	#writes: ProxyHandler<object> = {
		defineProperty: (t, p, d) => {
			const ok = Reflect.defineProperty(t, p, this.#admit_descriptor(p, d));
			if (ok) this.#publish();
			return ok;
		},
		setPrototypeOf: (t, proto) => {
			if (proto === Reflect.getPrototypeOf(t)) return true;
			throw new OgygiaError('shared_state_not_plain', {
				name: this.#name,
				reason: "Cannot change a value's prototype"
			});
		}
	};

	/** Plain objects and arrays: reads wrap, so array methods called on the proxy trip its traps. */
	#plain: ProxyHandler<object> = {
		...this.#writes,
		get: (t, p, proxy) => {
			if (p === this.#own) return t;
			const v = Reflect.get(t, p);
			if (typeof v === 'function') return INSERTS.has(v) ? this.#inserting(t, v, proxy) : v;
			return this.#proxy(v);
		},
		deleteProperty: (t, p) => {
			Reflect.deleteProperty(t, p);
			this.#publish();
			return true;
		}
	};

	/** Internal-slot built-ins (Map/Set/Date/RegExp) reject a Proxy receiver, so their methods run
	 *  against the target and any call publishes (microtask-debounced). */
	#slotted: ProxyHandler<object> = {
		...this.#writes,
		get: (t, p, proxy) => {
			if (p === this.#own) return t;
			const v = Reflect.get(t, p);
			if (typeof v !== 'function') return v;
			if (INSERTS.has(v)) return this.#inserting(t, v, proxy);
			return (...args: unknown[]) => {
				const r = (v as (...a: unknown[]) => unknown).apply(t, args);
				this.#publish();
				return r;
			};
		}
	};

	/** One of the INSERTS bound to its target: the arguments are admitted before the call, and a
	 *  call that returns its target (`Map#set`, `fill`) returns the proxy, so a chain stays inside;
	 *  anything else it returns (`splice`'s removed items) is wrapped too. */
	#inserting(t: object, method: unknown, proxy: unknown): (...args: unknown[]) => unknown {
		return (...args) => {
			for (let i = 0; i < args.length; i++) args[i] = this.#admit(args[i]);
			const r = (method as (...a: unknown[]) => unknown).apply(t, args);
			this.#publish();
			return r === t ? proxy : this.#proxy(r);
		};
	}

	constructor(name: string, initial: T) {
		this.#name = name;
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

	#publish() {
		// mutations arrive in bursts (push = index set + length set) — one notification per microtask
		if (this.#publish_queued) return;
		this.#publish_queued = true;
		tasks.micro(() => {
			this.#publish_queued = false;
			const store = page_store();
			const entry = store.map.get(this.#name)!;
			entry.version++;
			store.target.dispatchEvent(new CustomEvent('og:shared', { detail: this.#name }));
		});
	}

	/** What a nested write stores, as a whole write would: an inert primitive as it is, a value
	 *  already in this state (one of its proxies) as itself, anything else through the membrane. */
	#admit(value: unknown): unknown {
		if (typeof value === 'object') {
			if (value === null) return value;
			const target = (value as Record<symbol, unknown>)[this.#own];
			return target !== undefined ? target : snapshot(this.#name, value);
		}
		if (typeof value === 'function' || typeof value === 'symbol')
			return snapshot(this.#name, value);
		return value;
	}

	/** A define's descriptor with its value admitted; a getter or setter is a function, so it throws. */
	#admit_descriptor(p: PropertyKey, d: PropertyDescriptor): PropertyDescriptor {
		if ('get' in d || 'set' in d) {
			throw new OgygiaError('shared_state_not_plain', {
				name: this.#name,
				reason: `Cannot define a getter or setter (property: ${String(p)})`
			});
		}
		if ('value' in d) d.value = this.#admit(d.value);
		return d;
	}

	/** Deep mutation proxy: any nested write publishes, and passes the membrane first. */
	#proxy(value: unknown): unknown {
		if (value === null || typeof value !== 'object') return value;
		const slotted =
			value instanceof Map ||
			value instanceof Set ||
			value instanceof Date ||
			value instanceof RegExp;
		return new Proxy(value, slotted ? this.#slotted : this.#plain);
	}

	/** The value — reactive wherever Svelte is watching, plain everywhere else. */
	get current(): T {
		this.#subscribe();
		return this.#proxy(page_store().map.get(this.#name)!.value) as T;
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

function vanilla(name: string): VanillaHandle {
	const store = page_store();
	if (!store.map.has(name)) store.map.set(name, { value: read_seed(name), version: 0 });
	return {
		get: () => store.map.get(name)!.value,
		set: (v) => {
			const entry = store.map.get(name)!;
			entry.value = snapshot(name, v); // same membrane as the Svelte door
			entry.version++;
			store.target.dispatchEvent(new CustomEvent('og:shared', { detail: name }));
		},
		subscribe: (fn) => {
			const on = (e: Event) => {
				if ((e as CustomEvent).detail === name) fn(store.map.get(name)!.value);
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
