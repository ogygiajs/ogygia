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
import { defaultStringifyOperations, parse, stringify } from 'devalue';
import type { StringifyOperations } from 'devalue';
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
		return parse(stringify(value, undefined, { operations: THROUGH_STATE })) as T;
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

const {
	apply,
	construct,
	defineProperty: define,
	deleteProperty: remove,
	get: read,
	getOwnPropertyDescriptor: own_descriptor,
	getPrototypeOf: proto_of,
	set: write_through
} = Reflect;
const has_own = Object.hasOwn;
const is_same = Object.is;
const is_array = Array.isArray;
const OwnProxy = Proxy;
const OwnWeakMap = WeakMap;
const OwnMap = Map;
const OwnDate = Date;
const OwnRegExp = RegExp;
const OBJECT_PROTO = Object.prototype;

function intrinsic<F>(owner: object, key: PropertyKey): F {
	return read(owner, key) as F;
}

function accessor<F>(owner: object, key: PropertyKey): F {
	return own_descriptor(owner, key)!.get as F;
}

function next_of(kind: new () => object, iterate: Native<[], object>): Native<[], Step> {
	return intrinsic(proto_of(apply(iterate, new kind(), []))!, 'next');
}

const map_get = intrinsic<Native<[unknown]>>(Map.prototype, 'get');
const map_has = intrinsic<Native<[unknown], boolean>>(Map.prototype, 'has');
const map_set = intrinsic<Native<[unknown, unknown]>>(Map.prototype, 'set');
const map_delete = intrinsic<Native<[unknown], boolean>>(Map.prototype, 'delete');
const map_clear = intrinsic<Native<[]>>(Map.prototype, 'clear');
const map_size = accessor<Native<[], number>>(Map.prototype, 'size');
const map_entries = intrinsic<Native<[], object>>(Map.prototype, 'entries');
const map_next = next_of(Map, map_entries);
const MAP_UPSERTS = typeof read(Map.prototype, 'getOrInsertComputed') === 'function';
const set_has = intrinsic<Native<[unknown], boolean>>(Set.prototype, 'has');
const set_add = intrinsic<Native<[unknown]>>(Set.prototype, 'add');
const set_delete = intrinsic<Native<[unknown], boolean>>(Set.prototype, 'delete');
const set_clear = intrinsic<Native<[]>>(Set.prototype, 'clear');
const set_size = accessor<Native<[], number>>(Set.prototype, 'size');
const set_values = intrinsic<Native<[], object>>(Set.prototype, 'values');
const set_next = next_of(Set, set_values);
const weak_get = intrinsic<Native<[unknown], object | undefined>>(WeakMap.prototype, 'get');
const weak_set = intrinsic<Native<[object, object]>>(WeakMap.prototype, 'set');
const date_get_time = intrinsic<Native<[], number>>(Date.prototype, 'getTime');
const date_to_iso = intrinsic<Native<[], string>>(Date.prototype, 'toISOString');
const date_set_time = intrinsic<Native<[number], number>>(Date.prototype, 'setTime');
const regexp_source = accessor<Native<[], string>>(RegExp.prototype, 'source');
const regexp_compile = intrinsic<Native<[object]> | undefined>(RegExp.prototype, 'compile');
const REGEXP_FLAGS = [
	['d', 'hasIndices'],
	['g', 'global'],
	['i', 'ignoreCase'],
	['m', 'multiline'],
	['s', 'dotAll'],
	['u', 'unicode'],
	['v', 'unicodeSets'],
	['y', 'sticky']
]
	.filter(([, key]) => own_descriptor(RegExp.prototype, key!) !== undefined)
	.map(([flag, key]) => ({
		flag: flag!,
		key: key!,
		get: accessor<Native<[], boolean>>(RegExp.prototype, key!)
	}));

const TYPED_PROTO = proto_of(Uint8Array.prototype)!;
const typed_tag = accessor<Native<[], string | undefined>>(TYPED_PROTO, Symbol.toStringTag);
const typed_length = accessor<Native<[], number>>(TYPED_PROTO, 'length');
const typed_offset = accessor<Native<[], number>>(TYPED_PROTO, 'byteOffset');
const typed_size = accessor<Native<[], number>>(TYPED_PROTO, 'byteLength');
const typed_buffer = accessor<Native<[], ArrayBuffer>>(TYPED_PROTO, 'buffer');
const typed_set = intrinsic<Native<[object]>>(TYPED_PROTO, 'set');
const view_offset = accessor<Native<[], number>>(DataView.prototype, 'byteOffset');
const view_size = accessor<Native<[], number>>(DataView.prototype, 'byteLength');
const view_buffer = accessor<Native<[], ArrayBuffer>>(DataView.prototype, 'buffer');
const buffer_size = accessor<Native<[], number>>(ArrayBuffer.prototype, 'byteLength');
const url_href = own_descriptor(URL.prototype, 'href')!;
const url_get_href = url_href.get as Native<[], string>;
const url_set_href = url_href.set as Native<[string]>;
const url_search = own_descriptor(URL.prototype, 'search')!;
const url_get_search = url_search.get as Native<[], string>;
const url_set_search = url_search.set as Native<[string]>;
const params_string = intrinsic<Native<[], string>>(URLSearchParams.prototype, 'toString');
const params_append = intrinsic<Native<[string, string]>>(URLSearchParams.prototype, 'append');
const params_delete = intrinsic<Native<[string]>>(URLSearchParams.prototype, 'delete');
const params_entries = intrinsic<Native<[], object>>(URLSearchParams.prototype, 'entries');
const params_next = next_of(URLSearchParams, params_entries);
const OwnObject = Object;
const OwnUint8Array = Uint8Array;
const OwnDataView = DataView;
const OwnURL = URL;
const OwnURLSearchParams = URLSearchParams;
const TYPED: ReadonlyMap<PropertyKey, new (...args: unknown[]) => object> = new Map(
	[
		'Int8Array',
		'Uint8Array',
		'Uint8ClampedArray',
		'Int16Array',
		'Uint16Array',
		'Float16Array',
		'Int32Array',
		'Uint32Array',
		'Float32Array',
		'Float64Array',
		'BigInt64Array',
		'BigUint64Array'
	]
		.filter((name) => typeof read(globalThis, name) === 'function')
		.map((name) => [
			name as PropertyKey,
			read(globalThis, name) as new (...args: unknown[]) => object
		])
);

interface Members {
	calls: Map<PropertyKey, Method>;
	getters: Map<PropertyKey, Native>;
	setters: Map<PropertyKey, Native>;
}

function members_of(protos: readonly object[]): Members {
	const out: Members = { calls: new Map(), getters: new Map(), setters: new Map() };
	for (const proto of protos) {
		for (const key of Reflect.ownKeys(proto)) {
			const d = own_descriptor(proto, key)!;
			if (key === 'constructor') continue;
			if (typeof d.value === 'function' && !out.calls.has(key))
				out.calls.set(key, d.value as Method);
			if (d.get && !out.getters.has(key)) out.getters.set(key, d.get as Native);
			if (d.set && !out.setters.has(key)) out.setters.set(key, d.set as Native);
		}
	}
	return out;
}

function lookup<V>(table: ReadonlyMap<PropertyKey, V>, key: PropertyKey): V | undefined {
	return apply(map_get, table, [key]) as V | undefined;
}

function entry_of(store: Store, name: string): Entry | undefined {
	return apply(map_get, store.map, [name]) as Entry | undefined;
}

function value_of(value: unknown): PropertyDescriptor {
	return { __proto__: null, value } as PropertyDescriptor;
}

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
			entry_of(store, name)!.version++;
			store.target.dispatchEvent(new CustomEvent('og:shared', { detail: name }));
		});
	};
}

function branded(check: Native<[], unknown>, v: object): boolean {
	try {
		apply(check, v, []);
		return true;
		// oxlint-disable-next-line ogygia/no-silent-failures -- a captured getter throws exactly when v lacks its internal slot: the throw is the answer
	} catch {
		return false;
	}
}

function flags_of(r: object): string {
	let flags = '';
	for (let i = 0; i < REGEXP_FLAGS.length; i++) {
		const f = REGEXP_FLAGS[i]!;
		if (apply(f.get, r, [])) flags += f.flag;
	}
	return flags;
}

interface Leaf {
	brand(v: object): boolean;
	tag(t: object): string;
	value(t: object): unknown;
	calls: ReadonlyMap<PropertyKey, Method>;
	getters: ReadonlyMap<PropertyKey, Native>;
	setters: ReadonlyMap<PropertyKey, Native>;
	direct: ReadonlySet<PropertyKey>;
	slots: ReadonlySet<PropertyKey>;
	elements: boolean;
	refused: ReadonlySet<PropertyKey>;
	copy(m: StateMembrane, t: object): object;
	mark(copy: object): unknown;
	settle(m: StateMembrane, t: object, copy: object, before: unknown): boolean;
}

type LeafSpec = Partial<Leaf> & Pick<Leaf, 'brand' | 'tag' | 'copy'>;

const NONE: ReadonlySet<PropertyKey> = new Set();

function leaf(members: Members, spec: LeafSpec): Leaf {
	return {
		...members,
		direct: NONE,
		slots: NONE,
		elements: false,
		refused: NONE,
		value: () => undefined,
		mark: () => undefined,
		settle: () => false,
		...spec
	};
}

function has_key(set: ReadonlySet<PropertyKey>, key: PropertyKey): boolean {
	return apply(set_has, set, [key]);
}

function every_getter(members: Members): ReadonlySet<PropertyKey> {
	return new Set(members.getters.keys());
}

const DATE_READS = [
	'valueOf',
	'toISOString',
	'toString',
	'toDateString',
	'toTimeString',
	'toUTCString',
	'toGMTString'
];

const DATE_DIRECT: ReadonlySet<PropertyKey> = new Set(
	Reflect.ownKeys(Date.prototype).filter(
		(key) => typeof key === 'string' && (key.startsWith('get') || DATE_READS.includes(key))
	)
);

const DATE = leaf(members_of([Date.prototype]), {
	brand: (v) => branded(date_get_time, v),
	tag: () => 'Date',
	value: (t) => {
		const time = apply(date_get_time, t, []);
		return time !== time ? '' : apply(date_to_iso, t, []);
	},
	copy: (_, t) => construct(OwnDate, [apply(date_get_time, t, [])]),
	direct: DATE_DIRECT,
	settle: (_, t, copy) => {
		const time = apply(date_get_time, copy, []);
		if (is_same(time, apply(date_get_time, t, []))) return false;
		apply(date_set_time, t, [time]);
		return true;
	}
});

const REGEXP_SLOTS: ReadonlySet<PropertyKey> = new Set([
	'source',
	...REGEXP_FLAGS.map((f) => f.key)
]);

const REGEXP = leaf(members_of([RegExp.prototype]), {
	brand: (v) => branded(regexp_source, v),
	tag: () => 'RegExp',
	slots: REGEXP_SLOTS,
	value: (t) => ({ source: apply(regexp_source, t, []), flags: flags_of(t) }),
	copy: (m, t) => {
		const copy = construct(OwnRegExp, [apply(regexp_source, t, []), flags_of(t)]);
		define(copy, 'lastIndex', value_of(m.wrap(read(t, 'lastIndex'))));
		return copy;
	},
	settle: (m, t, copy) => {
		let changed = false;
		const last = m.admit(read(copy, 'lastIndex'));
		const source = apply(regexp_source, copy, []);
		if (source !== apply(regexp_source, t, []) || flags_of(copy) !== flags_of(t)) {
			apply(regexp_compile!, t, [copy]);
			changed = true;
		}
		if (!is_same(last, read(t, 'lastIndex'))) {
			define(t, 'lastIndex', value_of(last));
			changed = true;
		}
		return changed;
	}
});

function fresh(bytes: Uint8Array): Uint8Array {
	const copy = construct(OwnUint8Array, [apply(typed_length, bytes, [])]) as Uint8Array;
	apply(typed_set, copy, [bytes]);
	return copy;
}

function settle_bytes(into: Uint8Array, now: Uint8Array, before: Uint8Array): boolean {
	let changed = false;
	const n = apply(typed_length, now, []);
	for (let i = 0; i < n; i++) {
		const b = now[i]!;
		if (b !== before[i] && b !== into[i]) {
			into[i] = b;
			changed = true;
		}
	}
	return changed;
}

function typed_bytes(v: object): Uint8Array {
	return construct(OwnUint8Array, [
		apply(typed_buffer, v, []),
		apply(typed_offset, v, []),
		apply(typed_size, v, [])
	]) as Uint8Array;
}

function typed_kind(v: object): new (...args: unknown[]) => object {
	return lookup(TYPED, apply(typed_tag, v, []) as PropertyKey)!;
}

function subarray(this: object, begin?: unknown, end?: unknown): object {
	const kind = typed_kind(this);
	const len = apply(typed_length, this, []);
	const from = index(begin, len);
	const to = end === undefined ? len : index(end, len);
	const size = read(kind, 'BYTES_PER_ELEMENT') as number;
	return construct(kind, [
		apply(typed_buffer, this, []),
		apply(typed_offset, this, []) + from * size,
		Math.max(to - from, 0)
	]);
}

function binary(
	protos: readonly object[],
	spec: Pick<Leaf, 'brand' | 'tag'> & Partial<Leaf>,
	bytes: (v: object) => Uint8Array,
	rebuild: (t: object, buffer: ArrayBuffer) => object
): Leaf {
	const members = members_of(protos);
	return leaf(members, {
		slots: every_getter(members),
		copy: (_, t) => rebuild(t, apply(typed_buffer, fresh(bytes(t)), [])),
		mark: (copy) => fresh(bytes(copy)),
		settle: (_, t, copy, before) => settle_bytes(bytes(t), bytes(copy), before as Uint8Array),
		...spec
	});
}

const SUBARRAY: ReadonlySet<PropertyKey> = new Set(['subarray']);

function typed_leaf(name: PropertyKey, kind: new (...args: unknown[]) => object): Leaf {
	const out = binary(
		[read(kind, 'prototype') as object, TYPED_PROTO],
		{
			brand: (v) => apply(typed_tag, v, []) === name,
			tag: () => name as string,
			direct: SUBARRAY,
			elements: true
		},
		typed_bytes,
		(_, buffer) => construct(kind, [buffer])
	);
	(out.calls as Map<PropertyKey, Method>).set('subarray', subarray as Method);
	return out;
}

const TYPED_LEAVES: ReadonlyMap<PropertyKey, Leaf> = new Map(
	[...TYPED].map(([name, kind]) => [name, typed_leaf(name, kind)])
);

const DETACHING: ReadonlySet<PropertyKey> = new Set(['transfer', 'transferToFixedLength']);

const ARRAY_BUFFER = binary(
	[ArrayBuffer.prototype],
	{
		brand: (v) => branded(buffer_size, v),
		tag: () => 'ArrayBuffer',
		refused: DETACHING
	},
	(v) => construct(OwnUint8Array, [v]) as Uint8Array,
	(_, buffer) => buffer
);

const DATA_VIEW = binary(
	[DataView.prototype],
	{ brand: (v) => branded(view_size, v), tag: () => 'DataView' },
	(v) =>
		construct(OwnUint8Array, [
			apply(view_buffer, v, []),
			apply(view_offset, v, []),
			apply(view_size, v, [])
		]) as Uint8Array,
	(_, buffer) => construct(OwnDataView, [buffer])
);

function boxed(proto: object, tag: string): Leaf {
	const unbox = intrinsic<Native>(proto, 'valueOf');
	return leaf(members_of([proto]), {
		brand: (v) => branded(unbox, v),
		tag: () => tag,
		value: (t) => apply(unbox, t, []),
		copy: (_, t) => OwnObject(apply(unbox, t, [])) as object
	});
}

const PARAMS_OF = new OwnWeakMap<object, object>();
const URL_OF = new OwnWeakMap<object, object>();

// @why Node's URL href getter serializes the URL's own linked searchParams with the live URLSearchParams#toString, so a stored URL never gets one (test: test/shared-state.test.ts › a patched URLSearchParams#toString never receives the stored URL's own search params)
function search_params(this: object): object {
	const made = apply(weak_get, PARAMS_OF, [this]);
	if (made) return made;
	const params = construct(OwnURLSearchParams, []);
	apply(weak_set, PARAMS_OF, [this, params]);
	apply(weak_set, URL_OF, [params, this]);
	return params;
}

const URL_MEMBERS = members_of([URL.prototype]);
URL_MEMBERS.getters.set('searchParams', search_params as Native);

const URL_KIND = leaf(URL_MEMBERS, {
	brand: (v) => branded(url_get_href, v),
	tag: () => 'URL',
	value: (t) => apply(url_get_href, t, []),
	slots: every_getter(URL_MEMBERS),
	copy: (_, t) => construct(OwnURL, [apply(url_get_href, t, [])]),
	settle: (_, t, copy) => {
		const href = apply(url_get_href, copy, []);
		if (href === apply(url_get_href, t, [])) return false;
		apply(url_set_href, t, [href]);
		return true;
	}
});

function pairs(params: object): unknown[][] {
	const out: unknown[][] = [];
	const it = apply(params_entries, params, []);
	for (let r = apply(params_next, it, []); !r.done; r = apply(params_next, it, [])) {
		define(out, out.length, value_of(r.value));
	}
	return out;
}

function params_source(t: object): string {
	const url = apply(weak_get, URL_OF, [t]);
	return url ? apply(url_get_search, url, []) : apply(params_string, t, []);
}

const PARAMS = leaf(members_of([URLSearchParams.prototype]), {
	brand: (v) => branded(params_string, v),
	tag: () => 'URLSearchParams',
	value: (t) => apply(params_string, construct(OwnURLSearchParams, [params_source(t)]), []),
	copy: (_, t) => construct(OwnURLSearchParams, [params_source(t)]),
	mark: (copy) => apply(params_string, copy, []),
	settle: (_, t, copy, before) => {
		const now = apply(params_string, copy, []);
		if (now === before) return false;
		const url = apply(weak_get, URL_OF, [t]);
		if (url) {
			const search = now === '' ? '' : `?${now}`;
			if (search === apply(url_get_search, url, [])) return false;
			apply(url_set_search, url, [search]);
			return true;
		}
		const old = pairs(t);
		for (let i = 0; i < old.length; i++) apply(params_delete, t, [old[i]![0] as string]);
		const items = pairs(copy);
		for (let i = 0; i < items.length; i++) {
			apply(params_append, t, [items[i]![0] as string, items[i]![1] as string]);
		}
		return true;
	}
});

const TEMPORAL = read(globalThis, 'Temporal') as Record<string, unknown> | undefined;

function temporal(name: string): Leaf {
	const kind = read(TEMPORAL!, name) as object;
	const proto = read(kind, 'prototype') as object;
	const from = read(kind, 'from') as Native<[object], object>;
	const to_json = intrinsic<Native>(proto, 'toJSON');
	const to_string = intrinsic<Native>(proto, 'toString');
	const members = members_of([proto]);
	return leaf(members, {
		brand: (v) => branded(to_json, v),
		tag: () => `Temporal.${name}`,
		value: (t) => apply(to_string, t, []),
		slots: every_getter(members),
		copy: (_, t) => apply(from, kind, [t])
	});
}

const LEAVES: readonly Leaf[] = [
	DATE,
	REGEXP,
	ARRAY_BUFFER,
	DATA_VIEW,
	boxed(Number.prototype, 'Number'),
	boxed(String.prototype, 'String'),
	boxed(Boolean.prototype, 'Boolean'),
	boxed(BigInt.prototype, 'BigInt'),
	URL_KIND,
	PARAMS,
	...[
		'Duration',
		'Instant',
		'PlainDate',
		'PlainTime',
		'PlainDateTime',
		'PlainMonthDay',
		'PlainYearMonth',
		'ZonedDateTime'
	]
		.filter((name) => TEMPORAL !== undefined && typeof read(TEMPORAL, name) === 'function')
		.map(temporal)
];

function leaf_of(t: object): Leaf | undefined {
	const typed = apply(typed_tag, t, []);
	if (typed !== undefined) return lookup(TYPED_LEAVES, typed);
	for (let i = 0; i < LEAVES.length; i++) if (LEAVES[i]!.brand(t)) return LEAVES[i];
	return undefined;
}

const MEMBRANE_OF = new OwnWeakMap<object, StateMembrane>();

function held_in_state(v: unknown): { m: StateMembrane; t: object } | undefined {
	if (v === null || typeof v !== 'object') return undefined;
	const m = apply(weak_get, MEMBRANE_OF, [v]) as StateMembrane | undefined;
	return m && { m, t: m.unwrap(v) as object };
}

function tag_of(t: object): string {
	if (is_array(t)) return 'Array';
	if (branded(map_size, t)) return 'Map';
	if (branded(set_size, t)) return 'Set';
	return leaf_of(t)?.tag(t) ?? 'Object';
}

function slot_value(v: unknown, base: (v: never) => unknown): never {
	const held = held_in_state(v);
	return (held ? leaf_of(held.t)!.value(held.t) : base(v as never)) as never;
}

const BASE = defaultStringifyOperations;

const THROUGH_STATE: Partial<StringifyOperations> = {
	tagOf: (v) => {
		const held = held_in_state(v);
		return held ? tag_of(held.t) : BASE.tagOf(v);
	},
	unbox: (v) => slot_value(v, BASE.unbox),
	toISOString: (v) => slot_value(v, BASE.toISOString),
	toStringValue: (v) => slot_value(v, BASE.toStringValue),
	regExpInfo: (v) => slot_value(v, BASE.regExpInfo),
	viewInfo: (v) => {
		const held = held_in_state(v);
		if (!held) return BASE.viewInfo(v);
		const { m, t } = held;
		const typed = apply(typed_tag, t, []) !== undefined;
		const buffer = apply(typed ? typed_buffer : view_buffer, t, []);
		const size = apply(typed ? typed_size : view_size, t, []);
		return {
			buffer: m.wrap(buffer) as ArrayBuffer,
			byteOffset: apply(typed ? typed_offset : view_offset, t, []),
			byteLength: size,
			length: typed ? apply(typed_length, t, []) : size,
			bufferByteLength: apply(buffer_size, buffer, [])
		};
	},
	toArrayBuffer: (v) => {
		const held = held_in_state(v);
		if (!held) return BASE.toArrayBuffer(v);
		return apply(typed_buffer, fresh(construct(OwnUint8Array, [held.t]) as Uint8Array), []);
	}
};

type Insert = (m: StateMembrane, t: unknown[], proxy: unknown, args: unknown[]) => unknown;

function put(t: object, k: number, v: unknown): void {
	if (has_own(t, k)) {
		(t as unknown[])[k] = v;
		return;
	}
	define(t, k, {
		__proto__: null,
		value: v,
		writable: true,
		enumerable: true,
		configurable: true
	} as PropertyDescriptor);
}

function move(t: unknown[], from: number, to: number): void {
	if (has_own(t, from)) put(t, to, t[from]);
	else remove(t, to);
}

function integer(v: unknown): number {
	const n = +(v as number);
	return n !== n ? 0 : Math.trunc(n);
}

function index(v: unknown, len: number): number {
	const rel = integer(v);
	return rel < 0 ? Math.max(len + rel, 0) : Math.min(rel, len);
}

function splice(m: StateMembrane, t: unknown[], at: number, removing: number, items: unknown[]) {
	const len = t.length;
	const n = items.length;
	if (n < removing) for (let k = at; k < len - removing; k++) move(t, k + removing, k + n);
	else if (n > removing)
		for (let k = len - removing; k > at; k--) move(t, k + removing - 1, k + n - 1);
	for (let i = 0; i < n; i++) put(t, at + i, items[i]);
	define(t, 'length', value_of(len - removing + n));
	m.publish();
}

const ARRAY_INSERTS: ReadonlyMap<PropertyKey, Insert> = new Map<PropertyKey, Insert>([
	[
		'push',
		(m, t, _, args) => {
			const items = m.admit_all(args, 0);
			if (items.length > 0) splice(m, t, t.length, 0, items);
			return t.length;
		}
	],
	[
		'unshift',
		(m, t, _, args) => {
			const items = m.admit_all(args, 0);
			if (items.length > 0) splice(m, t, 0, 0, items);
			return t.length;
		}
	],
	[
		'splice',
		(m, t, _, args) => {
			const len = t.length;
			const at = args.length > 0 ? index(args[0], len) : 0;
			let removing = args.length === 0 ? 0 : len - at;
			if (args.length > 1) removing = Math.min(Math.max(integer(args[1]), 0), len - at);
			const items = m.admit_all(args, 2);
			const removed: unknown[] = [];
			for (let i = 0; i < removing; i++) {
				if (has_own(t, at + i)) put(removed, i, m.wrap(t[at + i]));
			}
			define(removed, 'length', value_of(removing));
			if (removing > 0 || items.length > 0) splice(m, t, at, removing, items);
			return removed;
		}
	],
	[
		'fill',
		(m, t, proxy, args) => {
			const len = t.length;
			const from = index(args[1], len);
			const to = args[2] === undefined ? len : index(args[2], len);
			if (from >= to) return proxy;
			const value = m.admit(args[0]);
			let changed = false;
			for (let k = from; k < to; k++) {
				if (!has_own(t, k) || !is_same(t[k], value)) changed = true;
				put(t, k, value);
			}
			if (changed) m.publish();
			return proxy;
		}
	]
]);

function element(p: PropertyKey): p is string {
	return typeof p === 'string' && (p === '-0' || `${+p}` === p);
}

function plain_descriptor(d: PropertyDescriptor): PropertyDescriptor {
	const out = { __proto__: null } as PropertyDescriptor;
	if (has_own(d, 'value')) out.value = d.value;
	if (has_own(d, 'writable')) out.writable = d.writable;
	if (has_own(d, 'enumerable')) out.enumerable = d.enumerable;
	if (has_own(d, 'configurable')) out.configurable = d.configurable;
	return out;
}

function same(own: PropertyDescriptor | undefined, d: PropertyDescriptor): boolean {
	if (own === undefined || !has_own(own, 'value')) return false;
	if (has_own(d, 'value') && !is_same(own.value, d.value)) return false;
	return (
		(d.writable === undefined || d.writable === own.writable) &&
		(d.enumerable === undefined || d.enumerable === own.enumerable) &&
		(d.configurable === undefined || d.configurable === own.configurable)
	);
}

class StateMembrane {
	#name: string;
	#publish: () => void;
	#target_of_proxy = new OwnWeakMap<object, object>();
	#proxy_of_target = new OwnWeakMap<object, object>();
	#map: ProxyHandler<object> | undefined;
	#set: ProxyHandler<object> | undefined;

	constructor(name: string, publish: () => void) {
		this.#name = name;
		this.#publish = publish;
	}

	#writes: ProxyHandler<object> = {
		defineProperty: (t, p, d) => this.#define(t, p, d, p === 'length' && is_array(t)),
		setPrototypeOf: (t, proto) => {
			if (proto === proto_of(t)) return true;
			throw this.#not_plain("Cannot change a value's prototype");
		},
		preventExtensions: () => {
			throw this.#not_plain('Cannot freeze, seal or make a value non-extensible');
		},
		getOwnPropertyDescriptor: (t, p) => {
			const d = own_descriptor(t, p);
			if (d && has_own(d, 'value')) d.value = this.wrap(d.value);
			return d;
		},
		deleteProperty: (t, p) => {
			if (!has_own(t, p)) return true;
			const ok = remove(t, p);
			if (ok) this.#publish();
			return ok;
		}
	};

	#plain = {
		__proto__: null,
		...this.#writes,
		get: (t, p, proxy) => {
			const v = read(t, p, proxy);
			if (typeof v !== 'function') return this.#own(t, p, v);
			const insert = is_array(t) ? lookup(ARRAY_INSERTS, p) : undefined;
			return insert ? (...args: unknown[]) => insert(this, t as unknown[], proxy, args) : v;
		}
	} as ProxyHandler<object>;

	#keyed_handler(
		methods: ReadonlyMap<PropertyKey, Method>,
		size: Native<[], number>
	): ProxyHandler<object> {
		return {
			__proto__: null,
			...this.#writes,
			get: (t, p, proxy) => {
				if (has_own(t, p)) return this.#own(t, p, read(t, p));
				if (p === 'size') return apply(size, t, []);
				return lookup(methods, p) ?? read(t, p, proxy);
			}
		} as ProxyHandler<object>;
	}

	#leaf_handler(kind: Leaf): ProxyHandler<object> {
		return {
			__proto__: null,
			...this.#writes,
			get: (t, p, proxy) => {
				if (has_own(t, p)) return this.#own(t, p, read(t, p));
				const call = lookup(kind.calls, p);
				if (call) return this.#leaf(t, kind, p, call, proxy);
				const getter = lookup(kind.getters, p);
				if (!getter) return read(t, p, proxy);
				if (has_key(kind.slots, p)) return this.wrap(apply(getter, t, []));
				return apply(getter, kind.copy(this, t), []);
			},
			set: (t, p, v, proxy) => {
				const setter = has_own(t, p) ? undefined : lookup(kind.setters, p);
				if (!setter) return write_through(t, p, v, proxy);
				this.#settled(t, kind, setter as Method, [v]);
				return true;
			},
			defineProperty: (t, p, d) => this.#define(t, p, d, kind.elements && element(p))
		} as ProxyHandler<object>;
	}

	#leaves = new OwnMap<Leaf, ProxyHandler<object>>();

	#define(t: object, p: PropertyKey, d: PropertyDescriptor, converted: boolean): boolean {
		const own = own_descriptor(t, p);
		const admitted = this.#admit_descriptor(p, d, own, converted);
		const ok = define(t, p, admitted);
		if (ok && !same(own, converted ? own_descriptor(t, p)! : admitted)) this.#publish();
		return ok;
	}

	#own(t: object, p: PropertyKey, v: unknown): unknown {
		if (v === null || typeof v !== 'object' || !has_own(t, p)) return v;
		return this.wrap(v);
	}

	#leaf(
		t: object,
		kind: Leaf,
		p: PropertyKey,
		m: Method,
		proxy: unknown
	): (...args: unknown[]) => unknown {
		if (has_key(kind.direct, p)) return (...args) => this.wrap(apply(m, t, args));
		return (...args) => {
			if (has_key(kind.refused, p)) {
				throw this.#not_plain(
					`Cannot detach a stored ArrayBuffer (${String(p)}); slice() copies it`
				);
			}
			if (args.length > 0 && m === regexp_compile) args[0] = this.#pattern(args[0]);
			const r = this.#settled(t, kind, m, args);
			return r.result === r.copy ? proxy : r.result;
		};
	}

	#settled(t: object, kind: Leaf, m: Method, args: unknown[]): { copy: object; result: unknown } {
		const copy = kind.copy(this, t);
		const before = kind.mark(copy);
		const result = apply(m, copy, args);
		if (kind.settle(this, t, copy, before)) this.#publish();
		return { copy, result };
	}

	#pattern(arg: unknown): unknown {
		const t = this.unwrap(arg);
		return t !== arg && branded(regexp_source, t as object) ? t : arg;
	}

	#not_plain(reason: string): Error {
		return new OgygiaError('shared_state_not_plain', { name: this.#name, reason });
	}

	publish(): void {
		this.#publish();
	}

	target(self: unknown): object {
		const t = apply(weak_get, this.#target_of_proxy, [self]);
		return t ?? fail(TypeError, 'A method of a value in shared state was called on another value');
	}

	unwrap(value: unknown): unknown {
		if (value === null || typeof value !== 'object') return value;
		return apply(weak_get, this.#target_of_proxy, [value]) ?? value;
	}

	admit_all(values: unknown[], from: number): unknown[] {
		const out: unknown[] = [];
		const at: number[] = [];
		const fresh: unknown[] = [];
		for (let i = from; i < values.length; i++) {
			const v = values[i];
			const held = v !== null && typeof v === 'object' ? this.unwrap(v) : undefined;
			if (held !== undefined && held !== v) put(out, i - from, held);
			else if (
				v === null ||
				(typeof v !== 'object' && typeof v !== 'function' && typeof v !== 'symbol')
			) {
				put(out, i - from, v);
			} else {
				put(at, at.length, i - from);
				put(fresh, fresh.length, v);
			}
		}
		if (fresh.length === 0) return out;
		if (fresh.length === 1) {
			put(out, at[0]!, snapshot(this.#name, fresh[0]));
			return out;
		}
		const copies = snapshot(this.#name, fresh);
		for (let j = 0; j < at.length; j++) put(out, at[j]!, copies[j]);
		return out;
	}

	admit(value: unknown): unknown {
		if (typeof value === 'object') {
			if (value === null) return value;
			return apply(weak_get, this.#target_of_proxy, [value]) ?? snapshot(this.#name, value);
		}
		if (typeof value === 'function' || typeof value === 'symbol')
			return snapshot(this.#name, value);
		return value;
	}

	#admit_descriptor(
		p: PropertyKey,
		d: PropertyDescriptor,
		own: PropertyDescriptor | undefined,
		converted: boolean
	): PropertyDescriptor {
		if (typeof p === 'symbol') throw this.#not_plain(`Cannot use a symbol as a key (${String(p)})`);
		if (has_own(d, 'get') || has_own(d, 'set')) {
			throw this.#not_plain(`Cannot define a getter or setter (property: ${p})`);
		}
		const out = plain_descriptor(d);
		if (converted) {
			if (own === undefined) return out;
		} else if (has_own(d, 'value')) out.value = this.admit(d.value);
		if (!(out.writable ?? own?.writable ?? false)) {
			throw this.#not_plain(`Cannot define a read-only property (property: ${p})`);
		}
		if (!(out.configurable ?? own?.configurable ?? false) && own?.configurable !== false) {
			throw this.#not_plain(`Cannot define a non-configurable property (property: ${p})`);
		}
		return out;
	}

	#handler(value: object): ProxyHandler<object> {
		const proto = proto_of(value);
		if (proto === OBJECT_PROTO || proto === null || is_array(value)) return this.#plain;
		if (branded(map_size, value))
			return (this.#map ??= this.#keyed_handler(map_methods(this), map_size));
		if (branded(set_size, value))
			return (this.#set ??= this.#keyed_handler(set_methods(this), set_size));
		const kind = leaf_of(value);
		if (kind === undefined) return this.#plain;
		let handler = apply(map_get, this.#leaves, [kind]) as ProxyHandler<object> | undefined;
		if (!handler) {
			handler = this.#leaf_handler(kind);
			apply(map_set, this.#leaves, [kind, handler]);
		}
		return handler;
	}

	wrap(value: unknown): unknown {
		if (value === null || typeof value !== 'object') return value;
		const made = apply(weak_get, this.#proxy_of_target, [value]);
		if (made) return made;
		const proxy = new OwnProxy(value, this.#handler(value));
		apply(weak_set, MEMBRANE_OF, [proxy, this]);
		apply(weak_set, this.#proxy_of_target, [value, proxy]);
		apply(weak_set, this.#target_of_proxy, [proxy, value]);
		return proxy;
	}
}

function* handed_entries(
	m: StateMembrane,
	it: object,
	pick: 'keys' | 'values' | 'entries'
): Generator<unknown, undefined> {
	for (let r = apply(map_next, it, []); !r.done; r = apply(map_next, it, [])) {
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
	for (let r = apply(set_next, it, []); !r.done; r = apply(set_next, it, [])) {
		const member = m.wrap(r.value);
		yield pairs ? [member, member] : member;
	}
}

function members(m: StateMembrane, t: object): Set<unknown> {
	const out = new Set<unknown>();
	const it = apply(set_values, t, []);
	for (let r = apply(set_next, it, []); !r.done; r = apply(set_next, it, []))
		apply(set_add, out, [m.wrap(r.value)]);
	return out;
}

function map_methods(m: StateMembrane): ReadonlyMap<PropertyKey, Method> {
	const items = (pick: 'keys' | 'values' | 'entries'): Method =>
		function (this: unknown) {
			return handed_entries(m, apply(map_entries, m.target(this), []), pick);
		};
	const methods = new Map<PropertyKey, Method>([
		[
			'get',
			function (this: unknown, k: unknown) {
				return m.wrap(apply(map_get, m.target(this), [m.unwrap(k)]));
			}
		],
		[
			'has',
			function (this: unknown, k: unknown) {
				return apply(map_has, m.target(this), [m.unwrap(k)]);
			}
		],
		[
			'set',
			function (this: unknown, k: unknown, v: unknown) {
				const t = m.target(this);
				const both = m.admit_all([k, v], 0);
				const key = both[0];
				const value = both[1];
				if (apply(map_has, t, [key]) && is_same(apply(map_get, t, [key]), value)) return this;
				apply(map_set, t, [key, value]);
				m.publish();
				return this;
			}
		],
		[
			'delete',
			function (this: unknown, k: unknown) {
				const removed = apply(map_delete, m.target(this), [m.unwrap(k)]);
				if (removed) m.publish();
				return removed;
			}
		],
		[
			'clear',
			function (this: unknown) {
				const t = m.target(this);
				if (apply(map_size, t, []) === 0) return;
				apply(map_clear, t, []);
				m.publish();
			}
		],
		[
			'forEach',
			function (this: unknown, fn: unknown, self: unknown) {
				const it = apply(map_entries, m.target(this), []);
				const call = callable(fn);
				for (let r = apply(map_next, it, []); !r.done; r = apply(map_next, it, [])) {
					const pair = r.value as unknown[];
					apply(call, self, [m.wrap(pair[1]), m.wrap(pair[0]), this]);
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
			const held = m.unwrap(k);
			if (apply(map_has, t, [held])) return m.wrap(apply(map_get, t, [held]));
			const both = m.admit_all([k, v], 0);
			const key = both[0];
			const value = both[1];
			apply(map_set, t, [key, value]);
			m.publish();
			return m.wrap(value);
		});
		methods.set('getOrInsertComputed', function (this: unknown, k: unknown, fn: unknown) {
			const t = m.target(this);
			const call = callable(fn);
			const admitted = m.admit(k);
			const key = admitted === 0 ? 0 : admitted;
			if (apply(map_has, t, [key])) return m.wrap(apply(map_get, t, [key]));
			const value = m.admit(apply(call, undefined, [m.wrap(key)]));
			apply(map_set, t, [key, value]);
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
	return Boolean(apply(rec.has, rec.other, [member]));
}

interface Keys {
	it: object;
	next: Method;
}

function open_keys(rec: SetLike): Keys {
	const it: unknown = apply(rec.keys, rec.other, []);
	if (it === null || typeof it !== 'object')
		fail(TypeError, "A set-like's keys() must return an iterator");
	return { it, next: (it as { next: Method }).next };
}

function step(keys: Keys): unknown {
	const r: unknown = apply(keys.next, keys.it, []);
	if (r === null || typeof r !== 'object') fail(TypeError, 'An iterator result must be an object');
	if ((r as Step).done) return DONE;
	const v = (r as Step).value;
	return v === 0 ? 0 : v;
}

function close(keys: Keys): void {
	const ret = (keys.it as { return?: unknown }).return;
	if (ret === undefined || ret === null) return;
	const r: unknown = apply(ret as Method, keys.it, []);
	if (r === null || typeof r !== 'object') fail(TypeError, 'An iterator result must be an object');
}

function set_methods(m: StateMembrane): ReadonlyMap<PropertyKey, Method> {
	const items = (pairs: boolean): Method =>
		function (this: unknown) {
			return handed_members(m, apply(set_values, m.target(this), []), pairs);
		};
	return new Map<PropertyKey, Method>([
		[
			'has',
			function (this: unknown, v: unknown) {
				return apply(set_has, m.target(this), [m.unwrap(v)]);
			}
		],
		[
			'add',
			function (this: unknown, v: unknown) {
				const t = m.target(this);
				const value = m.admit(v);
				if (apply(set_has, t, [value])) return this;
				apply(set_add, t, [value]);
				m.publish();
				return this;
			}
		],
		[
			'delete',
			function (this: unknown, v: unknown) {
				const removed = apply(set_delete, m.target(this), [m.unwrap(v)]);
				if (removed) m.publish();
				return removed;
			}
		],
		[
			'clear',
			function (this: unknown) {
				const t = m.target(this);
				if (apply(set_size, t, []) === 0) return;
				apply(set_clear, t, []);
				m.publish();
			}
		],
		[
			'forEach',
			function (this: unknown, fn: unknown, self: unknown) {
				const it = apply(set_values, m.target(this), []);
				const call = callable(fn);
				for (let r = apply(set_next, it, []); !r.done; r = apply(set_next, it, [])) {
					const member = m.wrap(r.value);
					apply(call, self, [member, member, this]);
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
				for (let v = step(keys); v !== DONE; v = step(keys)) apply(set_add, out, [v]);
				return out;
			}
		],
		[
			'intersection',
			function (this: unknown, other: unknown) {
				const t = m.target(this);
				const rec = set_like(other);
				const out = new Set<unknown>();
				if (apply(set_size, t, []) <= rec.size) {
					const it = apply(set_values, t, []);
					for (let r = apply(set_next, it, []); !r.done; r = apply(set_next, it, [])) {
						const member = m.wrap(r.value);
						if (in_other(rec, member)) apply(set_add, out, [member]);
					}
					return out;
				}
				const keys = open_keys(rec);
				for (let v = step(keys); v !== DONE; v = step(keys)) {
					if (apply(set_has, t, [m.unwrap(v)])) apply(set_add, out, [v]);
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
				if (apply(set_size, t, []) <= rec.size) {
					const it = apply(set_values, out, []);
					for (let r = apply(set_next, it, []); !r.done; r = apply(set_next, it, [])) {
						if (in_other(rec, r.value)) apply(set_delete, out, [r.value]);
					}
					return out;
				}
				const keys = open_keys(rec);
				for (let v = step(keys); v !== DONE; v = step(keys)) apply(set_delete, out, [v]);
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
					if (apply(set_has, t, [m.unwrap(v)])) apply(set_delete, out, [v]);
					else apply(set_add, out, [v]);
				}
				return out;
			}
		],
		[
			'isSubsetOf',
			function (this: unknown, other: unknown) {
				const t = m.target(this);
				const rec = set_like(other);
				if (apply(set_size, t, []) > rec.size) return false;
				const it = apply(set_values, t, []);
				for (let r = apply(set_next, it, []); !r.done; r = apply(set_next, it, [])) {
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
				if (apply(set_size, t, []) < rec.size) return false;
				const keys = open_keys(rec);
				for (let v = step(keys); v !== DONE; v = step(keys)) {
					if (!apply(set_has, t, [m.unwrap(v)])) {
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
				if (apply(set_size, t, []) <= rec.size) {
					const it = apply(set_values, t, []);
					for (let r = apply(set_next, it, []); !r.done; r = apply(set_next, it, [])) {
						if (in_other(rec, m.wrap(r.value))) return false;
					}
					return true;
				}
				const keys = open_keys(rec);
				for (let v = step(keys); v !== DONE; v = step(keys)) {
					if (apply(set_has, t, [m.unwrap(v)])) {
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
		if (!entry_of(store, name)) {
			// first build to touch the name creates the entry; a server-printed seed wins over
			// the contract's default (the opening value is the SERVING page's truth). Both enter
			// through the membrane — the store never holds anything alive.
			const seed = read_seed(name);
			apply(map_set, store.map, [
				name,
				{ value: seed !== undefined ? seed : snapshot(name, initial), version: 0 }
			]);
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
		return this.#membrane.wrap(entry_of(page_store(), this.#name)!.value) as T;
	}

	set current(v: T) {
		entry_of(page_store(), this.#name)!.value = snapshot(this.#name, v);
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
	if (!entry_of(store, name)) {
		apply(map_set, store.map, [name, { value: read_seed(name), version: 0 }]);
	}
	return {
		get: () => frozen_copy(name, entry_of(store, name)!.value),
		set: (v) => {
			const entry = entry_of(store, name)!;
			entry.value = snapshot(name, v); // same membrane as the Svelte door
			entry.version++;
			store.target.dispatchEvent(new CustomEvent('og:shared', { detail: name }));
		},
		subscribe: (fn) => {
			const on = (e: Event) => {
				if ((e as CustomEvent).detail === name) fn(frozen_copy(name, entry_of(store, name)!.value));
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
