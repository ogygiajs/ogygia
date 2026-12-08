/**
 * THE PORTABLE FORM of a live region snippet — swapped in only where the snippet CROSSES.
 *
 * A `{#snippet}` handed to a component that may carry it into an island is branded at its definition
 * site (region-snippet.ts `og_portable`), but it stays the snippet as written: rendered where it is
 * written it runs in place, in the host's tree — the host's context, its scoped CSS, and any island
 * inside it a plain page island. Only a boundary needs the other shape: the body compiled to its own
 * entry, rendered in isolation on the server and hydrated alone on the client. That shape rides on the
 * snippet as `__ogPortable`, and the ONE thing that knows a value is crossing — the code preparing an
 * island's props (or a server-picked region's) for its render and its wire — swaps it in here, so the
 * server markup and the client's revived snippet are the same shape.
 *
 * Leaf module (no svelte imports): region.ts reaches it on both legs.
 */

import { BROWSER } from 'esm-env';

/** Where a branded snippet carries its portable form. */
export const PORTABLE_FORM = '__ogPortable';

type Branded = { [PORTABLE_FORM]?: unknown };
/** Any function a value can hold. */
export type Fn = (...args: never[]) => unknown;

const OBJECT_NAMES = BROWSER ? '' : Object.getOwnPropertyNames(Object.prototype).sort().join('\0');
const plain_protos = /* @__PURE__ */ new WeakMap<object, boolean>();
const BUILTIN_NAMES: readonly string[] = [
	'Object',
	'Array',
	'Date',
	'RegExp',
	'Map',
	'Set',
	'Number',
	'String',
	'Boolean',
	'BigInt',
	'ArrayBuffer',
	'DataView',
	'Int8Array',
	'Uint8Array',
	'Uint8ClampedArray',
	'Int16Array',
	'Uint16Array',
	'Int32Array',
	'Uint32Array',
	'Float16Array',
	'Float32Array',
	'Float64Array',
	'BigInt64Array',
	'BigUint64Array',
	'URL',
	'URLSearchParams'
];

class Builtins {
	static #protos: ReadonlySet<object> | null = null;

	static protos(): ReadonlySet<object> {
		if (Builtins.#protos !== null) return Builtins.#protos;
		const out = new Set<object>();
		const at = globalThis as Record<string, unknown>;
		// @why Node writes URL, URLSearchParams and Buffer as JavaScript classes, not native code, so this realm's are known by identity (test: packages/core/test/plain-function-prop.test.ts › %s is not refused)
		for (const name of BUILTIN_NAMES) Builtins.#add(out, at[name]);
		// @why a runtime can lack a Buffer global (an older Workers compatibility date, Deno) and still hand out Buffers from node:buffer (test: packages/core/test/portable-form-buffer.test.ts › a Buffer crosses where no Buffer global exists when the walk first runs)
		const process = at.process as
			| { getBuiltinModule?: (id: string) => { Buffer?: unknown } | undefined }
			| undefined;
		Builtins.#add(out, at.Buffer ?? process?.getBuiltinModule?.('node:buffer')?.Buffer);
		return (Builtins.#protos = out);
	}

	static #add(out: Set<object>, made: unknown): void {
		if (typeof made !== 'function') return;
		const proto: unknown = Object.getOwnPropertyDescriptor(made, 'prototype')?.value;
		if (typeof proto === 'object' && proto !== null) out.add(proto);
	}
}

function native_proto(p: object): boolean {
	const made_by: unknown = Object.getOwnPropertyDescriptor(p, 'constructor')?.value;
	return (
		typeof made_by === 'function' &&
		Object.getOwnPropertyDescriptor(made_by, 'prototype')?.value === p &&
		NATIVE_CODE.test(Function.prototype.toString.call(made_by))
	);
}

// @why where neither a Buffer global nor node:buffer can be reached, Buffer's prototype is known by its shape: a Uint8Array class named Buffer with isBuffer, from and alloc; a class faking all of that crosses, a known limit (test: packages/core/test/portable-form-buffer.test.ts › a Buffer crosses where neither a Buffer global nor a way to load node:buffer exists)
function buffer_proto(p: object): boolean {
	const made_by: unknown = Object.getOwnPropertyDescriptor(p, 'constructor')?.value;
	return (
		typeof made_by === 'function' &&
		made_by.name === 'Buffer' &&
		Object.getPrototypeOf(p) === Uint8Array.prototype &&
		['isBuffer', 'from', 'alloc'].every(
			(k) => typeof Object.getOwnPropertyDescriptor(made_by, k)?.value === 'function'
		)
	);
}

function is_plain(v: object): boolean {
	const proto = Object.getPrototypeOf(v) as object | null;
	if (proto === Object.prototype || proto === null) return true;
	if (BROWSER) return false;
	let plain = plain_protos.get(proto);
	if (plain === undefined) {
		plain =
			Object.getPrototypeOf(proto) === null ||
			Object.getOwnPropertyNames(proto).sort().join('\0') === OBJECT_NAMES;
		plain_protos.set(proto, plain);
	}
	return plain;
}

/**
 * `value` with every branded snippet in it (at any depth of plain objects and arrays) replaced by its
 * portable form. Copy-on-write: returns the SAME object when nothing in it is branded, and never
 * mutates the input.
 */
export function with_portable_forms<T>(value: T): T {
	return map_functions(value, to_portable);
}

const to_portable = (fn: Fn): unknown => (fn as Branded)[PORTABLE_FORM] ?? fn;

/**
 * `value` with every function in it (at any depth of plain objects and arrays; a store is a leaf)
 * replaced by what `swap_fn` returns for it. Copy-on-write: returns the SAME object when `swap_fn` changes nothing,
 * and never mutates the input.
 */
export function map_functions<T>(
	value: T,
	swap_fn: (fn: Fn) => unknown,
	json: ((v: object) => boolean) | null = null
): T {
	return swap(value, swap_fn, { loud: new WeakSet(), quiet: new WeakSet(), json }, false) as T;
}

type Seen = {
	loud: WeakSet<object>;
	quiet: WeakSet<object>;
	json: ((v: object) => boolean) | null;
};

const WITH_EXTRAS: ReadonlySet<string> = new Set([
	'[object Date]',
	'[object RegExp]',
	'[object Map]',
	'[object Set]',
	'[object Number]',
	'[object String]',
	'[object Boolean]',
	'[object BigInt]',
	'[object ArrayBuffer]',
	'[object DataView]',
	'[object URL]',
	'[object URLSearchParams]'
]);
const INDEX_RE = /^(?:0|[1-9]\d*)$/;
const NATIVE_CODE = /\{\s*\[native code\]\s*\}\s*$/;

const PARTS: readonly (keyof PropertyDescriptor)[] = ['value', 'get', 'set'];
const ALL_KEYS = 0;
const ELEMENTS = 1;
const HIDDEN_KEYS = 2;

function swap_extras(v: object, swap_fn: (fn: Fn) => unknown, seen: Seen, read: number): void {
	const keys = Reflect.ownKeys(v);
	const length = read === ELEMENTS ? (v as ArrayLike<unknown>).length : 0;
	for (let i = keys.length - 1; i >= 0; i--) {
		const k = keys[i];
		if (read === ELEMENTS && typeof k === 'string') {
			if (k === 'length') continue;
			if (INDEX_RE.test(k) && Number(k) < length) break;
		} else if (read === HIDDEN_KEYS && Object.prototype.propertyIsEnumerable.call(v, k)) continue;
		const held = Object.getOwnPropertyDescriptor(v, k);
		if (held !== undefined && 'value' in held) swap(held.value, swap_fn, seen, false);
	}
}

/**
 * True when `p` is a built-in prototype: this realm's, another realm's native one, or Buffer's.
 * Every walk of a prototype chain stops at the first one; each layer below it is the app's.
 */
export function builtin_proto(p: object): boolean {
	// @why another realm's built-in is known by its native constructor; a subclass fakes that only by setting its prototype's constructor to a Proxy or a bound function, which is rare and left as a known limit (test: packages/core/test/plain-function-prop.test.ts › %s from another realm is not refused)
	return Builtins.protos().has(p) || native_proto(p) || buffer_proto(p);
}

function swap_class(v: object, swap_fn: (fn: Fn) => unknown): object | null {
	let p = Object.getPrototypeOf(v) as object | null;
	for (; p !== null && !builtin_proto(p); p = Object.getPrototypeOf(p) as object | null) {
		for (const k of Reflect.ownKeys(p)) {
			if (k === 'constructor') continue;
			const held = Object.getOwnPropertyDescriptor(p, k)!;
			for (const part of PARTS) {
				const x: unknown = held[part];
				if (typeof x === 'function') swap_fn(x as Fn);
			}
		}
	}
	return p;
}

const SLOT_GETTERS: readonly (readonly [string, object, string])[] = BROWSER
	? []
	: [
			['Map', Map.prototype, 'size'],
			['Set', Set.prototype, 'size'],
			['ArrayBuffer', ArrayBuffer.prototype, 'byteLength']
		];

function slot_kind(v: object): string | null {
	if (ArrayBuffer.isView(v))
		return (
			(Reflect.get(Object.getPrototypeOf(Uint8Array.prototype) as object, Symbol.toStringTag, v) as
				| string
				| undefined) ?? 'DataView'
		);
	for (const [name, proto, key] of SLOT_GETTERS)
		try {
			Reflect.get(proto, key, v);
			return name;
			// oxlint-disable-next-line ogygia/no-silent-failures -- a getter that throws is the language's only test that `v` lacks this slot
		} catch {}
	return null;
}

function swap(v: unknown, swap_fn: (fn: Fn) => unknown, seen: Seen, quiet: boolean): unknown {
	if (typeof v === 'function') return quiet ? v : swap_fn(v as Fn);
	if (!v || typeof v !== 'object' || seen.loud.has(v) || (quiet && seen.quiet.has(v))) return v;
	if (typeof (v as { subscribe?: unknown }).subscribe === 'function') return v;
	if (seen.json !== null && seen.json(v)) return v;
	const visited = quiet ? seen.quiet : seen.loud;
	if (Array.isArray(v)) {
		visited.add(v);
		let out: unknown[] | null = null;
		for (let i = 0; i < v.length; i++) {
			const next = swap(v[i], swap_fn, seen, quiet);
			if (!Object.is(next, v[i])) (out ??= v.slice())[i] = next;
		}
		if (!BROWSER) {
			swap_extras(v, swap_fn, seen, ELEMENTS);
			swap_class(v, swap_fn);
		}
		return out ?? v;
	}
	if (!is_plain(v)) {
		if (BROWSER) return v;
		visited.add(v);
		const tag = Object.prototype.toString.call(v);
		if (ArrayBuffer.isView(v)) {
			swap_extras(v, swap_fn, seen, ELEMENTS);
			swap_class(v, swap_fn);
		} else if (WITH_EXTRAS.has(tag)) {
			swap_extras(v, swap_fn, seen, ALL_KEYS);
			swap_class(v, swap_fn);
			if (tag === '[object Map]')
				for (const [k, x] of v as Map<unknown, unknown>) {
					swap(k, swap_fn, seen, true);
					swap(x, swap_fn, seen, true);
				}
			else if (tag === '[object Set]')
				for (const x of v as Set<unknown>) swap(x, swap_fn, seen, true);
		}
		return v;
	}
	visited.add(v);
	if (!BROWSER && Object.getPrototypeOf(v) !== Object.prototype) {
		swap_class(v, swap_fn);
		const kind = slot_kind(v);
		if (kind !== null && Object.prototype.toString.call(v) !== `[object ${kind}]`)
			throw new Error(
				`a ${kind} whose prototype chain never reaches ${kind}.prototype would cross as a plain object, without its contents`
			);
	}
	let out: Record<string, unknown> | null = null;
	const keys = Object.keys(v);
	for (const k of keys) {
		const cur = (v as Record<string, unknown>)[k];
		const next = swap(cur, swap_fn, seen, quiet);
		if (!Object.is(next, cur))
			(out ??= Object.assign(Object.create(Object.getPrototypeOf(v) as object | null), v))[k] =
				next;
	}
	if (
		!BROWSER &&
		(Object.getOwnPropertyNames(v).length !== keys.length ||
			Object.getOwnPropertySymbols(v).length > 0)
	)
		swap_extras(v, swap_fn, seen, HIDDEN_KEYS);
	return out ?? v;
}
