// REGRESSION: a plain function passed as an island prop is indistinguishable from a Svelte snippet
// (both are functions), so ogygia freezes it via SSR — and when that fails it USED to blame "a snippet
// can't cross an island boundary", which is wrong when the author passed a callback, not a snippet.
// The error must lead with "function", name the prop, and put the plain-function case first.
import { describe, expect, it, vi } from 'vitest';
import vm from 'node:vm';
import { parse } from 'devalue';
import { prepare_region_props } from '../src/region-snippet.ts';
import { SnippetRender } from '../src/snippet-render.ts';
import { createRawSnippet, type Snippet } from 'svelte';
import * as fixture from './fixtures/BareSnippet.svelte';
import { derived, readable, writable } from 'svelte/store';
import { PropsWire } from '../src/server/props-wire.ts';
import { make_region_endpoint, mint_server_region } from '../src/server/region-endpoint.ts';
import { serialize_context, serialize_provided_context } from '../src/context-bridge.ts';
import { ogygiaServerTransport } from '../src/server/transport.ts';
import { REF_WIRE_KEY } from '../src/ref.ts';
import { store_methods } from '../src/store-transport.ts';
import { key_name } from '../src/contract/context-key.ts';
import { json_node, measure, MeasureMemo } from '../src/seed-refs.ts';

// the mark ogygia's server build gives every compiled snippet and createRawSnippet
const SNIPPET = Symbol.for('ogygia.snippet');
const marked = <T extends object>(fn: T): T => Object.assign(fn, { [SNIPPET]: true });
const bare_snippet = () =>
	marked((fixture as unknown as { bare_snippet: () => Snippet }).bare_snippet());
const SVELTE_SERVER: string = 'svelte/internal/server';
const { invalid_default_snippet } = (await import(SVELTE_SERVER)) as {
	invalid_default_snippet: () => void;
};

SnippetRender.install();

describe('a plain function passed as an island prop', () => {
	it('errors as a FUNCTION (not a snippet), naming the prop and the callback case', () => {
		// A callback, not a snippet — rendering it as a snippet throws, which is the crossing failure.
		const onSelect = (item: unknown) => {
			throw new Error(`I am a callback for ${String(item)}, not a snippet`);
		};
		let err: Error | null = null;
		try {
			prepare_region_props({ onSelect });
		} catch (e) {
			err = e as Error;
		}
		expect(err, 'expected prepare_region_props to throw for a plain function prop').toBeTruthy();
		const msg = err!.message;
		expect(msg, msg).toMatch(/prop `onSelect`/);
		expect(msg, msg).toMatch(/is a function that can't cross the island boundary/);
		// leads with the plain-function cause, not a bare "snippet" framing
		expect(msg, msg).toMatch(/PLAIN function/);
		expect(msg, msg).not.toMatch(/^\[ogygia\] a snippet can't cross/);
	});

	it('a callback that does not throw is refused before it runs, never crossing as an empty snippet', () => {
		let calls = 0;
		const onSave = () => (calls += 1);
		expect(() => prepare_region_props({ onSave })).toThrow(
			/prop `onSave` is a function that can't cross the island boundary/
		);
		expect(calls, 'the callback ran on the server').toBe(0);
	});

	it('a callback that takes arguments and never throws is refused, never crossing as an empty snippet (#2272)', () => {
		const saved: unknown[] = [];
		const onSave = (value: unknown) => void saved.push(value);
		expect(() => prepare_region_props({ onSave }, '/src/lib/Editor.svelte')).toThrow(
			/island \/src\/lib\/Editor\.svelte: prop `onSave` is a function that can't cross the island boundary/
		);
	});

	it.each([
		['sets a page value from a field of it', (item: { id?: unknown }) => void (item.id ?? 0)],
		['reads a length', (s: { length?: number }) => s.length],
		['writes it into a string', (v: unknown) => `${String(v)}${v as string}`],
		['is async', async (v: { id?: unknown }) => v.id]
	])(
		'a callback that only reads its argument (one that %s) is refused, never crossing as an empty snippet (#2272)',
		(_, onSave) => {
			expect(() => prepare_region_props({ onSave }, 'Probe')).toThrow(
				/island Probe: prop `onSave` is a function that can't cross/
			);
		}
	);

	it('a marked snippet that takes arguments and renders an empty value still freezes (#2272)', () => {
		const text = marked((r: { push(s: string): void }, value?: () => string) =>
			r.push(value?.() ?? '')
		);
		const out = prepare_region_props({ text });
		expect((out.text as { __ogRegion?: { h: string } }).__ogRegion?.h).toBe('');
	});

	it('names the island entry and points at import.meta.og.$', () => {
		expect(() => prepare_region_props({ onSave: () => 1 }, '/src/lib/Editor.svelte')).toThrow(
			/island \/src\/lib\/Editor\.svelte: prop `onSave`[\s\S]*import\.meta\.og\.\$/
		);
	});

	it('a compiled parameterless snippet and a createRawSnippet, marked by the build, freeze and are never refused', () => {
		const compiled = bare_snippet();
		const raw = marked(createRawSnippet(() => ({ render: () => '<p>raw</p>' })));
		const out = prepare_region_props({ compiled, raw });
		const html = (v: unknown) => (v as { __ogRegion?: { h: string } }).__ogRegion?.h;
		expect(html(out.compiled)).toBe('<h2>hi</h2>');
		expect(html(out.raw)).toBe('<p>raw</p>');
	});

	it("Svelte's invalid_default_snippet children keep Svelte's own reason, not the plain-function one", () => {
		expect(() => prepare_region_props({ children: invalid_default_snippet })).toThrow(
			/invalid_default_snippet/
		);
		expect(() => prepare_region_props({ children: invalid_default_snippet })).not.toThrow(
			/takes no arguments/
		);
	});

	it('a real region snippet (branded) passes through untouched', () => {
		const snip = Object.assign(() => {}, { __ogRegion: { m: 'static' as const, h: '<i>x</i>' } });
		const out = prepare_region_props({ children: snip });
		// branded → not re-frozen, same reference kept
		expect(out.children).toBe(snip);
	});
});

describe('a callback inside a prop (#2385)', () => {
	const cross = (v: unknown) =>
		new PropsWire(prepare_region_props({ v }, 'Probe'), 'Probe').wire(null).text;
	const callback = (item: unknown) => void item;
	it.each([
		['an object', { config: { onSelect: callback } }],
		['an array', [callback]],
		['a Map', new Map([['onSelect', callback]])],
		['a Set', new Set([callback])],
		["a store's value", writable(callback)],
		['an object, taking no arguments', { config: { onSave: () => 1 } }]
	])('a callback inside %s is refused, never crossing as an empty snippet', (_, v) => {
		expect(() => cross(v)).toThrow(/function_prop_cannot_cross/);
	});

	it("a callback in a server region's props is refused, never crossing to its render as an empty snippet", () => {
		expect(() => mint_server_region('Probe', { onSave: callback })).toThrow(
			/function_prop_cannot_cross/
		);
	});

	it('a callback in an object that takes no arguments is refused before it runs, naming the prop that holds it', () => {
		let calls = 0;
		const handlers = { onSave: () => (calls += 1) };
		expect(() => prepare_region_props({ handlers }, 'Probe')).toThrow(
			/island Probe: prop `handlers` is a function that can't cross/
		);
		expect(calls, 'the callback ran on the server').toBe(0);
	});

	it("an object's own method (toJSON) is refused, not frozen", () => {
		expect(() => prepare_region_props({ item: { id: 1, toJSON: () => 'one' } })).toThrow(
			/function_prop_cannot_cross/
		);
	});

	it('a compiled snippet nested in a prop still freezes to its HTML before the body renders', () => {
		const out = prepare_region_props({ rows: [{ icon: bare_snippet() }] });
		const icon = (out.rows as { icon: { __ogRegion?: { h: string } } }[])[0].icon;
		expect(icon.__ogRegion?.h).toBe('<h2>hi</h2>');
	});

	it('a refusal on the wire, inside a Map the props walk does not enter, names the island and the prop', () => {
		expect(() => cross(new Map([['onSelect', callback]]))).toThrow(
			/^\[ogygia\] island Probe: a function inside prop `v` is a function that can't cross/
		);
	});

	it('a snippet inside an object or an array still freezes to its HTML', () => {
		const raw = marked(createRawSnippet(() => ({ render: () => '<p>raw</p>' })));
		expect(cross({ slots: { raw }, list: [bare_snippet()] })).toMatch(
			/\\u003Cp>raw\\u003C\/p>[\s\S]*\\u003Ch2>hi\\u003C\/h2>/
		);
	});
});

describe('a Svelte component passed as a prop (#2522)', () => {
	const component = () => {
		const C = (r: { push(s: string): void }) => r.push('<p>card</p>');
		return Object.assign(C, { [Symbol.for('ogygia.component')]: true });
	};

	it('is refused, naming the prop, never frozen to its default render', () => {
		expect(() => prepare_region_props({ Icon: component() }, 'Probe')).toThrow(
			/island Probe: prop `Icon` is a function that can't cross[\s\S]*Svelte component/
		);
	});

	it('says what to do in words that fit an island and a region alike', () => {
		expect(() => prepare_region_props({ Icon: component() }, 'Probe')).toThrow(
			/Svelte component, which crosses neither as a snippet nor as a value: import it in the component that renders it, or pass a snippet that renders it/
		);
	});

	it('inside an object or a Map is refused too', () => {
		expect(() => prepare_region_props({ icons: { close: component() } })).toThrow(
			/Svelte component/
		);
		expect(() =>
			new PropsWire(prepare_region_props({ m: new Map([['c', component()]]) }), 'Probe').wire(null)
		).toThrow(/island Probe: a function inside prop `m`[\s\S]*Svelte component/);
	});
});

describe('a store in a prop crosses live, its methods never taken for callbacks (#2385)', () => {
	it.each([
		['writable', () => writable(0)],
		['readable', () => readable(0)],
		['derived', () => derived(writable(1), (n: number) => n * 2)]
	])('a %s store crosses as itself, at the top of the props or inside an object', (_, make) => {
		const count = make();
		const out = prepare_region_props({ count, nested: { count } }, 'P');
		expect(out.count).toBe(count);
		expect((out.nested as { count: unknown }).count).toBe(count);
		expect(new PropsWire(out, 'P').wire(null).text).toMatch(/store/);
	});
});

describe('a null-prototype object in a prop (#2385)', () => {
	it.each([
		['NaN', Number.NaN],
		['a snippet', bare_snippet()]
	])('holding %s keeps its null prototype through the props walk', (_, held) => {
		const bag = Object.assign(Object.create(null) as Record<string, unknown>, { held, n: 1 });
		const out = prepare_region_props({ bag }, 'P');
		expect(Object.getPrototypeOf(out.bag)).toBe(null);
	});
});

it('a callback in a <Provide>’s values is refused, naming its context key (#2385)', () => {
	expect(() => serialize_context({ theme: 'dark', onSave: (x: unknown) => void x })).toThrow(
		/<Provide>: context key `onSave` is a function/
	);
});

const wire_of = (v: unknown) =>
	new PropsWire(prepare_region_props({ v }, 'Probe'), 'Probe').wire(null).text;

describe('a snippet is told from a callback by the mark the build gives it, never by calling it (#2531, #2532)', () => {
	// what `{#snippet empty()}{/snippet}` compiles to on the server, with the build's mark
	const empty = () => marked(function empty(_renderer: unknown) {});

	it('an empty compiled snippet crosses at every depth', () => {
		expect(() => wire_of({ rows: [{ icon: empty() }] })).not.toThrow();
		expect(() => wire_of(new Map([['a', empty()]]))).not.toThrow();
		expect(() => serialize_context({ footer: empty() })).not.toThrow();
	});

	it('a callback is refused without running: at the top, inside a Map, or in a <Provide>', () => {
		let calls = 0;
		const onSave = (v: unknown) => {
			calls++;
			void v;
		};
		expect(() => prepare_region_props({ onSave }, 'Probe')).toThrow(/can't cross/);
		expect(() => wire_of(new Map([['k', onSave]]))).toThrow(/can't cross/);
		expect(() => serialize_context({ onSave })).toThrow(/can't cross/);
		expect(calls, 'the callback ran on the server').toBe(0);
	});
});

describe('a store with methods of its own is refused, never crossing without them (#2385)', () => {
	const s = writable(0);
	class Svc {
		subscribe(run: (v: number) => void) {
			run(0);
			return () => {};
		}
		onClick() {}
	}
	it.each([
		[
			'an object with a store’s subscribe and a callback',
			{ subscribe: s.subscribe, onClick: () => 1 }
		],
		['a writable with a method added', Object.assign(writable(0), { reset: () => 1 })],
		['a subscribe and an add', { subscribe: s.subscribe, add: () => 1 }],
		['a class instance with a method besides subscribe', new Svc()]
	])('%s', (_, store) => {
		expect(() => wire_of({ api: store })).toThrow(/can't cross/);
	});
});

describe('a store refused in an island prop keeps its own words (#2385)', () => {
	class S2 {
		subscribe(run: (v: number) => void) {
			run(0);
			return () => {};
		}
		bump() {}
	}
	const wired = () =>
		new PropsWire(prepare_region_props({ s: new S2() }, 'Probe'), 'Probe').wire(null);

	it('names the island, the prop and the method, and how to fix it', () => {
		expect(wired).toThrow(/island Probe[\s\S]*prop `s`[\s\S]*`bump`/);
		expect(wired).toThrow(/import\.meta\.og\.store\(factory\)/);
	});

	it('is not told as a snippet that did not freeze', () => {
		expect(wired).not.toThrow(/Svelte snippet/);
	});
});

describe('a store with a method of its own is refused on every path it crosses by, each naming where (#2385)', () => {
	const with_reset = () => Object.assign(writable(0), { reset() {} });

	it('setContext leaves that key behind and says so, naming the key and the method, while the other keys cross', () => {
		const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const payload = serialize_provided_context(
				new Map<string, unknown>([
					['theme', 'dark'],
					['cart', with_reset()]
				])
			);
			expect(payload).toContain('dark');
			expect(said.mock.calls.flat().join('\n')).toMatch(
				/setContext: context key `cart`[\s\S]*`reset`/
			);
		} finally {
			said.mockRestore();
		}
	});

	it('a server region names its id and prop', () => {
		expect(() => mint_server_region('E', { s: with_reset() })).toThrow(
			/region E: prop `s`[\s\S]*`reset`/
		);
	});

	it('a held region names its id and prop, instead of degrading quietly', () => {
		expect(() => make_region_endpoint('E', { s: with_reset() })).toThrow(
			/region E: prop `s`[\s\S]*`reset`/
		);
	});

	it("Kit's transport (a load's data) names the method and speaks of the browser, not an island", () => {
		const encode = () => ogygiaServerTransport[REF_WIRE_KEY].encode(with_reset());
		expect(encode).toThrow(/`reset`/);
		expect(encode).toThrow(/load/);
		expect(encode).not.toThrow(/island boundary/);
	});

	it("Kit's transport keeps the refusal's own words for where, and adds that it was Kit's transport", () => {
		const encode = () => ogygiaServerTransport[REF_WIRE_KEY].encode(with_reset());
		expect(encode).toThrow(/a value that crosses, in Kit's transport/);
	});

	it('a method behind a getter is refused too, without running the getter', () => {
		let ran = 0;
		const store = Object.defineProperty(writable(0), 'reset', {
			get: () => {
				ran++;
				return () => 1;
			}
		});
		expect(() => wire_of({ s: store })).toThrow(/`reset`/);
		expect(ran).toBe(0);
	});

	it("a class store that extends a built-in is not refused for the built-in's methods", () => {
		class Bus extends EventTarget {
			subscribe(run: (v: number) => void) {
				run(0);
				return () => {};
			}
			set(_v: number) {}
			update(_f: (v: number) => number) {}
		}
		expect(() => wire_of({ s: new Bus() })).not.toThrow();
	});
});

describe('a region refuses a function or a store with methods in its props in words about a region (#2385, decision 143)', () => {
	const with_reset = () => Object.assign(writable(0), { reset() {} });

	it('a held region names the prop that is itself a function', () => {
		const mint = () => make_region_endpoint('E', { format: (n: number) => String(n) });
		expect(mint).toThrow(/region E: prop `format` is a function that can't cross into the region/);
		expect(mint).not.toThrow(/Island props/);
	});

	it('a held region names the prop that holds a function inside it', () => {
		expect(() => make_region_endpoint('E', { on: { save: (v: unknown) => v } })).toThrow(
			/region E: a function inside prop `on` is a function that can't cross into the region/
		);
	});

	it('a server region names the prop that is itself a function', () => {
		expect(() => mint_server_region('E', { format: (n: number) => String(n) })).toThrow(
			/region E: prop `format` is a function that can't cross into the region/
		);
	});

	it('a held region says the region rebuilds a store, not an island', () => {
		const mint = () => make_region_endpoint('E', { s: with_reset() });
		expect(mint).toThrow(/so the region rebuilds the store/);
		expect(mint).not.toThrow(/island/);
	});
});

describe('nothing callable crosses quietly, and a failure says where (#2385, review r6)', () => {
	const cb = () => 1;

	it.each([
		['an array', () => Object.assign([1], { extra: cb })],
		['a Date', () => Object.assign(new Date(0), { cb })],
		['a RegExp', () => Object.assign(/x/, { cb })],
		['a boxed BigInt', () => Object.assign(Object(1n) as object, { cb })]
	])('a callback kept as an extra property of %s is refused, naming the prop', (_, make) => {
		expect(() => prepare_region_props({ p: make() }, 'I')).toThrow(
			/island I: prop `p`[\s\S]*function_prop_cannot_cross|island I: prop `p` is a function|island I: a function inside prop `p`/
		);
	});

	it("a prop's getter that throws is reported naming the island and the prop", () => {
		const p = {
			get bad() {
				throw new Error('the getter failed');
			}
		};
		expect(() => prepare_region_props({ p }, 'I')).toThrow(
			/island "?I"?[\s\S]*prop `p`[\s\S]*the getter failed/
		);
	});

	it('a store from another realm with only subscribe, set and update crosses', () => {
		const realm = vm.createContext({});
		const store = vm.runInContext(
			'(() => { let v = 0; return { subscribe(f) { f(v); return () => {}; }, set(x) { v = x; }, update(g) { v = g(v); } }; })()',
			realm
		) as object;
		expect(store_methods(store)).toEqual([]);
		expect(() => wire_of({ s: store })).not.toThrow();
	});

	it("a Map subclass from another realm is not refused for Map's own methods", () => {
		const realm = vm.createContext({});
		const store = vm.runInContext(
			'class S extends Map { subscribe(f) { f(1); return () => {}; } set() { return this; } update() {} }; new S()',
			realm
		) as object;
		expect(store_methods(store)).toEqual([]);
	});

	it('a store with no prototype still has its own methods found', () => {
		const bare = Object.assign(Object.create(null) as object, writable(0), { reset() {} });
		expect(store_methods(bare).map((m) => m.name)).toEqual(['reset']);
	});

	it('a getter on a store is named an accessor, not a method', () => {
		class Counter {
			subscribe(run: (v: number) => void) {
				run(0);
				return () => {};
			}
			set(_v: number) {}
			update(_f: (v: number) => number) {}
			get count() {
				return 3;
			}
		}
		expect(() => wire_of({ s: new Counter() })).toThrow(/accessor `count`/);
	});

	it('a method under a symbol key is refused too', () => {
		const store = Object.assign(writable(0), { [Symbol('reset')]: () => 1 });
		expect(() => wire_of({ s: store })).toThrow(/Symbol\(reset\)/);
	});

	it("setContext's `__proto__` key ships as that key, never as the keys of its value", () => {
		const payload = serialize_provided_context(
			new Map<string, unknown>([
				['__proto__', { leaked: 1 }],
				['ok', 1]
			])
		)!;
		const out = parse(payload) as Record<string, unknown>;
		expect(Object.hasOwn(out, 'leaked')).toBe(false);
		expect(out.ok).toBe(1);
	});

	it('the server names a shared symbol key left behind as the app wrote it', () => {
		const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const name = key_name(Symbol.for('app-cart'))!;
			const payload = serialize_provided_context(
				new Map<string, unknown>([[name, Object.assign(writable(0), { reset() {} })]])
			)!;
			expect(said.mock.calls.flat().join('\n')).toContain("Symbol.for('app-cart')");
			expect(payload).toContain("Symbol.for('app-cart')");
		} finally {
			said.mockRestore();
		}
	});

	it('the server says a left-behind context key once per key, not on every request', () => {
		const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const bag = () =>
				new Map<string, unknown>([['once', Object.assign(writable(0), { reset() {} })]]);
			serialize_provided_context(bag());
			serialize_provided_context(bag());
			const lines =
				said.mock.calls
					.flat()
					.join('\n')
					.match(/context key `once`/g) ?? [];
			expect(lines.length).toBe(1);
		} finally {
			said.mockRestore();
		}
	});
});

describe('a function held where the props walk did not look is refused, never dropped (#2543)', () => {
	class Picks extends Array<number> {
		pick() {
			return this[0];
		}
	}
	const hidden = <T extends object>(v: T): T =>
		Object.defineProperty(v, 'onPick', { value: () => 1, enumerable: false });
	it.each([
		['a method on an Array subclass', () => Picks.from([1, 2])],
		['a non-enumerable function on an object', () => hidden({ id: 1 })],
		['a non-enumerable function on an array', () => hidden([1])],
		['a symbol-keyed function on an array', () => Object.assign([1], { [Symbol('cb')]: () => 1 })]
	])('%s is refused, naming the prop', (_, make) => {
		expect(() => prepare_region_props({ list: make() }, 'X')).toThrow(
			/island X: (?:prop `list` is a function|a function inside prop `list`)[\s\S]*function_prop_cannot_cross/
		);
	});
});

describe('a value the props walk reads past its enumerable keys crosses as before when it holds no function (#2543)', () => {
	it('an array from another realm crosses on the same lane as one from this realm', () => {
		const other = vm.runInNewContext('[1, 2]') as number[];
		expect(() => prepare_region_props({ v: other }, 'X')).not.toThrow();
		expect(wire_of(other)).toBe(wire_of([1, 2]));
	});

	it('an array whose prototype was set to Object.prototype is not refused for its inherited methods', () => {
		const odd = Object.setPrototypeOf([1], Object.prototype) as unknown[];
		expect(() => prepare_region_props({ v: odd }, 'X')).not.toThrow();
	});

	it('an array whose prototype was set to Object.prototype, holding undefined, is not refused for its inherited methods', () => {
		const odd = Object.setPrototypeOf([undefined], Object.prototype) as unknown[];
		expect(() => wire_of(odd)).not.toThrow();
	});

	it.each([
		[
			'a Date that holds itself',
			() => {
				const d = Object.assign(new Date(0), { self: null as unknown });
				d.self = d;
				return d;
			}
		],
		[
			'two Dates that hold each other',
			() => {
				const a = Object.assign(new Date(0), { other: null as unknown });
				a.other = Object.assign(new Date(1), { other: a });
				return a;
			}
		],
		[
			'a typed array that holds itself',
			() => {
				const u = Object.assign(new Uint8Array(1), { self: null as unknown });
				u.self = u;
				return u;
			}
		],
		[
			'a Map that holds itself',
			() => {
				const m = Object.assign(new Map(), { self: null as unknown });
				m.self = m;
				return m;
			}
		]
	])('%s crosses as before, never overflowing the stack', (_, make) => {
		expect(() => wire_of(make())).not.toThrow();
	});

	it('a hidden getter is never run while the props are read, so its error never escapes bare', () => {
		const item = Object.defineProperty({ id: 1 }, 'h', {
			get() {
				throw new Error('boom');
			}
		});
		expect(() => prepare_region_props({ item }, 'X')).not.toThrow();
	});
});

describe('a function held deeper where the props walk did not look is refused, never dropped (#2543)', () => {
	const cb = () => 1;
	class Firsts extends Array<number> {
		get first() {
			return this[0];
		}
	}
	class Walks extends Array<number> {
		[Symbol.for('walk')]() {
			return this[0];
		}
	}
	class Bytes extends Uint8Array {
		head() {
			return this[0];
		}
	}
	class Day extends Date {
		f() {
			return 1;
		}
	}
	class Table extends Map {
		f() {
			return 1;
		}
	}
	class Bag extends Set {
		f() {
			return 1;
		}
	}
	class Posing extends Uint8Array {
		get BYTES_PER_ELEMENT() {
			return 1;
		}
		f() {
			return this[0];
		}
	}
	class Owning extends Uint8Array {
		f() {
			return this[0];
		}
	}
	Object.defineProperty(Owning.prototype, 'BYTES_PER_ELEMENT', { value: 1 });
	class Named extends Uint8Array {
		f() {
			return this[0];
		}
	}
	Object.defineProperty(Named.prototype, 'constructor', { value: Uint8Array });
	const big_index = () => {
		const a = Object.assign([1], { cb }) as unknown as Record<string, unknown>;
		a['4294967295'] = 1;
		return a;
	};
	it.each([
		['an object holding a function, kept on an array', () => Object.assign([1], { meta: { cb } })],
		[
			'an object holding a function, under a hidden key',
			() => Object.defineProperty({ id: 1 }, 'meta', { value: { cb }, enumerable: false })
		],
		['a function kept on a typed array', () => Object.assign(new Uint8Array(2), { cb })],
		['a function kept on an array before a key past the last index', big_index],
		['a getter on an Array subclass', () => Firsts.from([1])],
		['a symbol-keyed method on an Array subclass', () => Walks.from([1])],
		['a method on a typed-array subclass', () => new Bytes(2)],
		['a method on a Date subclass', () => new Day(0)],
		['a method on a Map subclass', () => new Table()],
		['a method on a Set subclass', () => new Bag()],
		[
			'a method on a typed-array subclass that owns a BYTES_PER_ELEMENT getter',
			() => new Posing(1)
		],
		['a method on a typed-array subclass that owns a BYTES_PER_ELEMENT value', () => new Owning(1)],
		[
			'a method on a typed-array subclass whose constructor is set to a built-in',
			() => new Named(1)
		]
	])('%s is refused, naming the prop', (_, make) => {
		expect(() => prepare_region_props({ list: make() }, 'X')).toThrow(
			/island X: (?:prop `list` is a function|a function inside prop `list`)[\s\S]*function_prop_cannot_cross/
		);
	});
});

describe('a function the serializer would reach inside a Map, a Set or another realm’s object is refused, never dropped (#2543)', () => {
	const cb = () => 1;
	class Picks extends Array<number> {
		pick() {
			return this[0];
		}
	}
	class Day extends Date {
		f() {
			return 1;
		}
	}
	class Buffer2 extends ArrayBuffer {
		f() {
			return 1;
		}
	}
	class View extends DataView<ArrayBuffer> {
		f() {
			return 1;
		}
	}
	class Link extends URL {
		f() {
			return 1;
		}
	}
	class Query extends URLSearchParams {
		f() {
			return 1;
		}
	}
	const hidden = <T extends object>(v: T, key: PropertyKey = 'h'): T =>
		Object.defineProperty(v, key, { value: cb, enumerable: false });
	it.each([
		['an Array subclass with a method, in a Map', () => new Map([['a', Picks.from([1])]])],
		['an Array subclass with a method, in a Set', () => new Set([Picks.from([1])])],
		['a Date subclass with a method, in a Map', () => new Map([['a', new Day(0)]])],
		['an array with a hidden function, in a Map', () => new Map([['a', hidden([1])]])],
		[
			'an array with a symbol-keyed function, in a Map',
			() => new Map([['a', Object.assign([1], { [Symbol('s')]: cb })]])
		],
		[
			'an array with a callback kept on it, in a Map',
			() => new Map([['a', Object.assign([1], { cb })]])
		],
		['an object with a hidden function, in a Set', () => new Set([hidden({ a: 1 })])],
		['an object with a hidden function, as a Map key', () => new Map([[hidden({ a: 1 }), 1]])],
		[
			'an object from another realm with a hidden function',
			() => hidden(vm.runInNewContext('({ a: 1 })') as object)
		],
		[
			'an object from another realm holding an Array subclass with a method',
			() => Object.assign(vm.runInNewContext('({})') as object, { l: Picks.from([1]) })
		],
		['an object with a hidden symbol-keyed function', () => hidden({ a: 1 }, Symbol('s'))],
		['a method on an ArrayBuffer subclass', () => new Buffer2(1)],
		['a method on a DataView subclass', () => new View(new ArrayBuffer(1))],
		['a method on a URL subclass', () => new Link('https://example.com/')],
		['a method on a URLSearchParams subclass', () => new Query('a=1')]
	])('%s is refused, naming the prop', (_, make) => {
		expect(() => prepare_region_props({ list: make() }, 'X')).toThrow(
			/island X: (?:prop `list` is a function|a function inside prop `list`)[\s\S]*function_prop_cannot_cross/
		);
	});
});

describe('a subclass with nothing of its own crosses as its built-in does (#2543)', () => {
	class Plain extends Array<number> {}
	class Moment extends Date {}
	class Table extends Map<string, number> {}
	class Bytes extends Uint8Array {}
	it.each([
		['an Array subclass', () => Plain.from([1])],
		['a Date subclass', () => new Moment(0)],
		['a Map subclass', () => new Table([['a', 1]])],
		['a typed-array subclass', () => new Bytes(2)]
	])('%s with no method is not refused', (_, make) => {
		expect(() => wire_of(make())).not.toThrow();
	});

	it('a setter on an Array subclass is refused, naming the prop', () => {
		class Sets extends Array<number> {
			set first(v: number) {
				this[0] = v;
			}
		}
		expect(() => prepare_region_props({ list: Sets.from([1]) }, 'X')).toThrow(
			/island X: (?:prop `list` is a function|a function inside prop `list`)[\s\S]*function_prop_cannot_cross/
		);
	});
});

describe('a built-in a runtime writes in JavaScript crosses as before, and an odd one keeps a coded error (#2543)', () => {
	it.each([
		['a URL', () => new URL('https://example.com/a')],
		['a URLSearchParams', () => new URLSearchParams('a=1')],
		['a Buffer', () => Buffer.from('hi')],
		['a Buffer in an object in an array', () => [{ b: Buffer.from('x') }]],
		['a URL in a Map', () => new Map([['u', new URL('https://example.com/')]])]
	])('%s is not refused', (_, make) => {
		expect(() => wire_of(make())).not.toThrow();
	});

	it('a Map behind a Proxy fails with a coded error, never a bare TypeError', () => {
		expect(() => wire_of(new Proxy(new Map([['a', {}]]), {}))).toThrow(
			/^\[ogygia\][\s\S]*not serializable/
		);
	});

	it.each([
		[
			'a Set that holds itself, in a Map',
			() => {
				const s = new Set<unknown>();
				s.add(s);
				return new Map([['s', s]]);
			}
		],
		[
			'an object that holds itself, in a Map',
			() => {
				const o: Record<string, unknown> = {};
				o.self = o;
				return new Map([['o', o]]);
			}
		]
	])('%s crosses, never overflowing the stack', (_, make) => {
		expect(() => wire_of(make())).not.toThrow();
	});

	it('a snippet reached first inside a Map and then directly is still frozen where it is reached directly', () => {
		const o = { s: bare_snippet() };
		const out = prepare_region_props({ v: { m: new Map([['k', o]]), o } }, 'X');
		const held = (out.v as { o: { s: { __ogRegion?: { h: string } } } }).o.s;
		expect(held.__ogRegion?.h).toBe('<h2>hi</h2>');
	});
});

describe('a built-in from another realm crosses as one from this realm (#2543)', () => {
	it.each([
		['a Date', () => vm.runInNewContext('new Date(0)') as object],
		['a Map', () => vm.runInNewContext('new Map([["a", 1]])') as object],
		['a Set', () => vm.runInNewContext('new Set([1])') as object],
		['a RegExp', () => vm.runInNewContext('/x/g') as object],
		['a boxed Number', () => vm.runInNewContext('Object(1)') as object],
		['an ArrayBuffer', () => vm.runInNewContext('new ArrayBuffer(2)') as object],
		['a typed array', () => vm.runInNewContext('new Uint8Array(2)') as object],
		['an array holding a Date', () => vm.runInNewContext('[new Date(0)]') as object],
		[
			'a Date beside a Map',
			() => ({ d: vm.runInNewContext('new Date(0)') as object, m: new Map() })
		]
	])('%s from another realm is not refused', (_, make) => {
		expect(() => wire_of(make())).not.toThrow();
	});
});

describe('the props walk keeps its own answers apart (#2543)', () => {
	it('a function under a hidden key is refused as a function, not reported as a prop that could not be read', () => {
		const item = Object.defineProperty({ id: 1 }, 'h', { value: () => 1 });
		expect(() => prepare_region_props({ item }, 'X')).toThrow(/function_prop_cannot_cross/);
		expect(() => prepare_region_props({ item }, 'X')).not.toThrow(
			/prop_not_serializable|reading it threw/
		);
	});

	it('a node a measure left part-way, when a getter under it threw, is never read as JSON-exact', () => {
		const memo = new MeasureMemo();
		const node = {
			a: 1,
			bad: {
				get x() {
					throw new Error('boom');
				}
			}
		};
		expect(() => measure(node, memo)).toThrow(/boom/);
		expect(json_node(memo, node)).toBe(false);
	});

	it('an array whose prototype was set to Object.prototype stays on the JSON lane', () => {
		const odd = Object.setPrototypeOf([1], Object.prototype) as unknown[];
		const wire = new PropsWire(prepare_region_props({ v: odd }, 'Probe'), 'Probe').wire(null);
		expect(wire).toEqual({ text: '{"v":[1]}', json: true });
	});

	it('a function on an array made a prototype is refused, naming the prop', () => {
		const odd = Object.setPrototypeOf([1], Object.assign([], { m: () => 1 })) as unknown[];
		expect(() => prepare_region_props({ list: odd }, 'X')).toThrow(
			/island X: (?:prop `list` is a function|a function inside prop `list`)[\s\S]*function_prop_cannot_cross/
		);
	});
});
