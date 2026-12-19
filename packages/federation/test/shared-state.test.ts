// The SharedState MEMBRANE: only inert, devalue-representable data enters the page store —
// two builds' svelte runtimes must never see each other's live values. Reactive proxies
// degrade to snapshots; functions/class instances throw AT THE WRITE SITE.
import { types } from 'node:util';
import { describe, it, expect } from 'vitest';
import { stringify } from 'devalue';
import { SharedState } from '../src/shared-state.ts';

describe('SharedState membrane (devalue snapshot-on-write)', () => {
	it('plain data round-trips, devalue vocabulary included', () => {
		const s = new SharedState('t.plain', { items: [] as string[] });
		s.current = { items: ['a'] };
		expect(s.current.items).toEqual(['a']);
		const rich = new SharedState<{ when: Date; tags: Set<string> }>('t.rich', {
			when: new Date(0),
			tags: new Set(['x'])
		});
		expect(rich.current.when).toBeInstanceOf(Date);
		expect(rich.current.tags.has('x')).toBe(true);
	});

	it('writes are SNAPSHOTS — later mutation of the source object does not leak in', () => {
		const s = new SharedState('t.snap', { items: [] as string[] });
		const src = { items: ['a'] };
		s.current = src;
		src.items.push('LEAK');
		expect(s.current.items).toEqual(['a']);
	});

	it('a proxy degrades to a plain snapshot (reactive wrappers never enter the store)', () => {
		const s = new SharedState('t.proxy', { n: 0 });
		let reads = 0;
		const proxied = new Proxy({ n: 7 }, { get: (t, p) => (reads++, Reflect.get(t, p)) });
		s.current = proxied as { n: number };
		expect(reads).toBeGreaterThan(0); // the snapshot read THROUGH it…
		expect(s.current.n).toBe(7); // …and stored only the plain value
	});

	it('functions and class instances THROW loudly at the write site', () => {
		const s = new SharedState('t.alive', {} as Record<string, unknown>);
		expect(() => {
			s.current = { onSave: () => {} };
		}).toThrow(/plain data.*do not cross build boundaries/s);
		class Cart {
			items: string[] = [];
		}
		expect(() => {
			s.current = { cart: new Cart() };
		}).toThrow(/plain data/);
	});

	it('the vanilla door enforces the same membrane', () => {
		new SharedState('t.vanilla', { ok: true }); // installs globalThis.ogygia.shared
		const g = globalThis as {
			ogygia?: { shared?: (n: string) => { set(v: unknown): void } };
		};
		const handle = g.ogygia!.shared!('t.vanilla');
		expect(() => handle.set({ cb: () => {} })).toThrow(/plain data/);
	});
});

/** The page store's raw value for `name`, as every other build reads it. */
function raw(name: string): unknown {
	const g = globalThis as Record<symbol, { map: Map<string, { value: unknown; version: number }> }>;
	return g[Symbol.for('ogygia.shared')].map.get(name)!.value;
}

/** The page store's version for `name`: it moves once per published write. */
function version(name: string): number {
	const g = globalThis as Record<symbol, { map: Map<string, { value: unknown; version: number }> }>;
	return g[Symbol.for('ogygia.shared')].map.get(name)!.version;
}

/** Runs `write` and expects it to throw the membrane's own error. */
function expect_not_plain(write: () => unknown): void {
	let thrown: unknown;
	try {
		write();
	} catch (e) {
		thrown = e;
	}
	expect((thrown as { code?: string } | undefined)?.code).toBe('shared_state_not_plain');
	expect(String(thrown)).toMatch(/plain data.*do not cross build boundaries/s);
}

class Cart {
	items: string[] = [];
}

describe('SharedState membrane on nested writes', () => {
	it.each([
		['push', (a: unknown[]) => a.push(() => 1)],
		['unshift', (a: unknown[]) => a.unshift(() => 1)],
		['splice', (a: unknown[]) => a.splice(0, 0, () => 1)],
		['fill', (a: unknown[]) => a.fill(() => 1)],
		['an index write', (a: unknown[]) => (a[0] = () => 1)]
	])('%s of a function into a nested array throws at the write site', (_, write) => {
		const s = new SharedState(`t.nested.array.${_}`, {
			items: ['a'] as unknown[]
		});
		expect_not_plain(() => write(s.current.items));
		expect(raw(`t.nested.array.${_}`)).toEqual({ items: ['a'] });
	});

	it('a class instance assigned one level down throws at the write site', () => {
		const s = new SharedState('t.nested.class', {
			user: {} as Record<string, unknown>
		});
		expect_not_plain(() => (s.current.user.cart = new Cart()));
		expect((raw('t.nested.class') as { user: object }).user).toEqual({});
	});

	it('Object.defineProperty of a function on a nested object throws at the write site', () => {
		const s = new SharedState('t.nested.define', {
			user: {} as Record<string, unknown>
		});
		expect_not_plain(() => Object.defineProperty(s.current.user, 'cb', { value: () => 1 }));
		expect(Object.getOwnPropertyNames((raw('t.nested.define') as { user: object }).user)).toEqual(
			[]
		);
	});

	it('a getter defined on a nested object throws at the write site', () => {
		const s = new SharedState('t.nested.getter', {
			user: {} as Record<string, unknown>
		});
		expect_not_plain(() => Object.defineProperty(s.current.user, 'n', { get: () => 1 }));
		expect(Object.getOwnPropertyNames((raw('t.nested.getter') as { user: object }).user)).toEqual(
			[]
		);
	});

	it('a nested object cannot be turned into a class instance by changing its prototype', () => {
		const s = new SharedState('t.nested.proto', {
			user: {} as Record<string, unknown>
		});
		expect_not_plain(() => Object.setPrototypeOf(s.current.user, Cart.prototype));
		expect_not_plain(() => {
			(s.current.user as { __proto__: unknown }).__proto__ = Cart.prototype;
		});
		const user = (raw('t.nested.proto') as { user: object }).user;
		expect(Object.getPrototypeOf(user)).toBe(Object.prototype);
	});

	it('Map.set of a function throws at the write site, key or value', () => {
		const s = new SharedState('t.nested.map', {
			byId: new Map<unknown, unknown>([['a', 1]])
		});
		expect_not_plain(() => s.current.byId.set('b', () => 1));
		expect_not_plain(() => s.current.byId.set(() => 1, 'b'));
		expect((raw('t.nested.map') as { byId: Map<unknown, unknown> }).byId).toEqual(
			new Map([['a', 1]])
		);
	});

	it('Set.add of a function throws at the write site', () => {
		const s = new SharedState('t.nested.set', {
			tags: new Set<unknown>(['a'])
		});
		expect_not_plain(() => s.current.tags.add(() => 1));
		expect((raw('t.nested.set') as { tags: Set<unknown> }).tags).toEqual(new Set(['a']));
	});

	it('a function written onto a Map in shared state throws at the write site', () => {
		const s = new SharedState('t.nested.map-prop', {
			byId: new Map<string, number>()
		});
		expect_not_plain(() => {
			(s.current.byId as unknown as Record<string, unknown>).cb = () => 1;
		});
		expect(Object.keys((raw('t.nested.map-prop') as { byId: object }).byId)).toEqual([]);
	});

	it('a failed nested write leaves state unchanged and publishes nothing', async () => {
		const s = new SharedState('t.nested.unchanged', {
			items: ['a'] as unknown[],
			byId: new Map<string, unknown>([['a', 1]])
		});
		const before = version('t.nested.unchanged');
		expect_not_plain(() => s.current.items.push(new Cart()));
		expect_not_plain(() => s.current.byId.set('b', new Cart()));
		await Promise.resolve();
		expect(raw('t.nested.unchanged')).toEqual({
			items: ['a'],
			byId: new Map([['a', 1]])
		});
		expect((raw('t.nested.unchanged') as { items: unknown[] }).items.length).toBe(1);
		expect(version('t.nested.unchanged')).toBe(before);
	});

	it('a nested write stores a snapshot: later changes to the source do not leak in', () => {
		const s = new SharedState('t.nested.snap', {
			user: {} as Record<string, unknown>
		});
		const src = { name: 'a' };
		s.current.user.profile = src;
		src.name = 'LEAK';
		expect((raw('t.nested.snap') as { user: { profile: object } }).user.profile).toEqual({
			name: 'a'
		});
	});

	it('moving objects inside a nested array keeps them plain objects, not proxies', () => {
		const s = new SharedState('t.nested.move', { items: [{ n: 1 }, { n: 2 }] });
		s.current.items.reverse();
		const items = (raw('t.nested.move') as { items: object[] }).items;
		expect(items).toEqual([{ n: 2 }, { n: 1 }]);
		expect(items.map((i) => types.isProxy(i))).toEqual([false, false]);
	});

	it('an object copied from one field to another lands as plain data, not a proxy', () => {
		const s = new SharedState('t.nested.copy', {
			a: { n: 1 } as { n: number },
			b: null as { n: number } | null
		});
		s.current.b = s.current.a;
		const value = raw('t.nested.copy') as { b: object };
		expect(value.b).toEqual({ n: 1 });
		expect(types.isProxy(value.b)).toBe(false);
	});
});

interface Vanilla {
	get(): unknown;
	subscribe(fn: (v: unknown) => void): () => void;
}

/** The vanilla door's handle for `name`. */
function door(name: string): Vanilla {
	const g = globalThis as { ogygia?: { shared?: (n: string) => Vanilla } };
	return g.ogygia!.shared!(name);
}

/** Expects the page store to hold only plain data for `name`. */
function expect_store_plain(name: string): void {
	expect(() => stringify(raw(name))).not.toThrow();
}

type Box = Record<string, unknown>;

describe('SharedState reads hand out the state, never the raw store', () => {
	it.each([
		['Map#get', (m: Map<Box, Box>) => (m.get(m.keys().next().value!)!.fn = () => 1)],
		[
			'Map#values',
			(m: Map<Box, Box>) => {
				for (const v of m.values()) v.fn = () => 1;
			}
		],
		[
			'Map#keys',
			(m: Map<Box, Box>) => {
				for (const k of m.keys()) k.fn = () => 1;
			}
		],
		[
			'Map#entries',
			(m: Map<Box, Box>) => {
				for (const [, v] of m.entries()) v.fn = () => 1;
			}
		],
		[
			'iterating a Map',
			(m: Map<Box, Box>) => {
				for (const [k] of m) k.fn = () => 1;
			}
		],
		['spreading a Map', (m: Map<Box, Box>) => ([...m][0]![1].fn = () => 1)],
		['Map#forEach', (m: Map<Box, Box>) => m.forEach((v) => (v.fn = () => 1))]
	])('a function written through %s throws at the write site', (how, write) => {
		const name = `t.read.map.${how}`;
		const s = new SharedState(name, { byId: new Map<Box, Box>([[{ k: 1 }, { v: 1 }]]) });
		expect_not_plain(() => write(s.current.byId));
		expect_store_plain(name);
	});

	it.each([
		[
			'iterating a Set',
			(t: Set<Box>) => {
				for (const v of t) v.fn = () => 1;
			}
		],
		[
			'Set#values',
			(t: Set<Box>) => {
				for (const v of t.values()) v.fn = () => 1;
			}
		],
		[
			'Set#entries',
			(t: Set<Box>) => {
				for (const [v] of t.entries()) v.fn = () => 1;
			}
		],
		['spreading a Set', (t: Set<Box>) => ([...t][0]!.fn = () => 1)],
		['Set#forEach', (t: Set<Box>) => t.forEach((v) => (v.fn = () => 1))]
	])('a function written through %s throws at the write site', (how, write) => {
		const name = `t.read.set.${how}`;
		const s = new SharedState(name, { tags: new Set<Box>([{ n: 1 }]) });
		expect_not_plain(() => write(s.current.tags));
		expect_store_plain(name);
	});

	it('a function pushed into an array a Map#get returned throws at the write site', () => {
		const s = new SharedState('t.read.map.push', {
			byId: new Map([['a', { tags: [] as unknown[] }]])
		});
		expect_not_plain(() => s.current.byId.get('a')!.tags.push(() => 1));
		expect_store_plain('t.read.map.push');
	});

	it('a plain write through a Map#get value publishes', async () => {
		const s = new SharedState('t.read.map.publish', {
			byId: new Map([['a', { tags: [] as string[] }]])
		});
		const before = version('t.read.map.publish');
		s.current.byId.get('a')!.tags.push('x');
		await Promise.resolve();
		expect(version('t.read.map.publish')).toBe(before + 1);
	});

	it('a value a property descriptor hands out is the state, not the raw store', () => {
		const s = new SharedState('t.read.descriptor', { user: { profile: {} as Box } });
		const profile = Object.getOwnPropertyDescriptor(s.current.user, 'profile')!.value as Box;
		expect_not_plain(() => (profile.fn = () => 1));
		expect_store_plain('t.read.descriptor');
	});

	it("a function written through the vanilla door's get() throws at the write site", () => {
		new SharedState('t.read.vanilla', { byId: new Map<string, unknown>() });
		const value = door('t.read.vanilla').get() as { byId: Map<string, unknown> };
		expect_not_plain(() => value.byId.set('z', () => 1));
		expect_store_plain('t.read.vanilla');
	});

	it("a plain write through the vanilla door's get() publishes", async () => {
		new SharedState('t.read.vanilla.publish', { items: [] as string[] });
		const before = version('t.read.vanilla.publish');
		(door('t.read.vanilla.publish').get() as { items: string[] }).items.push('a');
		await Promise.resolve();
		expect(version('t.read.vanilla.publish')).toBe(before + 1);
	});

	it("a function written through a vanilla subscriber's value throws at the write site", async () => {
		const s = new SharedState('t.read.vanilla.sub', { user: {} as Box });
		let seen: Box | undefined;
		door('t.read.vanilla.sub').subscribe((v) => (seen = (v as { user: Box }).user));
		s.current = { user: {} };
		await Promise.resolve();
		expect(seen).toEqual({});
		expect_not_plain(() => (seen!.fn = () => 1));
		expect_store_plain('t.read.vanilla.sub');
	});

	it('keys and members handed out by iteration still find their entries', () => {
		const s = new SharedState('t.read.identity', {
			byId: new Map<Box, number>([[{ k: 1 }, 1]]),
			tags: new Set<Box>([{ n: 1 }])
		});
		const m = s.current.byId;
		const [key] = [...m.keys()];
		expect(m.get(key!)).toBe(1);
		expect(m.has(key!)).toBe(true);
		const t = s.current.tags;
		const [member] = [...t];
		expect(t.has(member!)).toBe(true);
		t.add(member!);
		expect(t.size).toBe(1);
		expect(m.delete(key!)).toBe(true);
		expect(t.delete(member!)).toBe(true);
		expect(raw('t.read.identity')).toEqual({ byId: new Map(), tags: new Set() });
	});

	it('reading a Map in shared state publishes nothing', async () => {
		const s = new SharedState('t.read.quiet', { byId: new Map([['a', 1]]) });
		const before = version('t.read.quiet');
		s.current.byId.get('a');
		s.current.byId.has('a');
		s.current.byId.forEach(() => {});
		await Promise.resolve();
		expect(version('t.read.quiet')).toBe(before);
	});
});

describe('SharedState trusts only its own proxies, by identity', () => {
	it('an object whose prototype is a state proxy throws at the write site', () => {
		const s = new SharedState('t.trust.create', { a: { n: 1 } as Box, b: null as unknown });
		expect_not_plain(() => (s.current.b = Object.create(s.current.a) as unknown));
		expect(raw('t.trust.create')).toEqual({ a: { n: 1 }, b: null });
	});

	it('a proxy that answers every key with 0 is stored as a copy, not as 0', () => {
		const s = new SharedState('t.trust.default', { x: null as unknown });
		s.current.x = new Proxy({}, { get: () => 0 });
		expect((raw('t.trust.default') as { x: unknown }).x).toEqual({});
	});

	it('a proxy that answers every symbol with a live object stores no function', () => {
		const s = new SharedState('t.trust.symbol', { x: null as unknown });
		const live = { fn: () => 1 };
		s.current.x = new Proxy({}, { get: (_t, k) => (typeof k === 'symbol' ? live : undefined) });
		expect((raw('t.trust.symbol') as { x: unknown }).x).toEqual({});
		expect_store_plain('t.trust.symbol');
	});
});

describe('SharedState rejects a define the store cannot keep', () => {
	it.each([
		['non-writable, non-configurable', { value: { y: 1 }, writable: false, configurable: false }],
		['non-writable', { value: 1, writable: false, configurable: true }],
		['non-configurable', { value: 1, writable: true, configurable: false }],
		['new with no flags (both default to false)', { value: { y: 1 } }]
	])('a %s define throws the membrane error and changes nothing', async (how, d) => {
		const name = `t.define.${how}`;
		const s = new SharedState(name, { user: {} as Box });
		const before = version(name);
		expect_not_plain(() => Object.defineProperty(s.current.user, 'x', d));
		await Promise.resolve();
		expect(raw(name)).toEqual({ user: {} });
		expect(version(name)).toBe(before);
	});

	it('a getter defined over an existing field throws the membrane error and changes nothing', () => {
		const s = new SharedState('t.define.getter', { user: { n: 1 } as Box });
		expect_not_plain(() => Object.defineProperty(s.current.user, 'n', { get: () => 2 }));
		expect(raw('t.define.getter')).toEqual({ user: { n: 1 } });
	});

	it('a symbol key throws the membrane error and changes nothing', () => {
		const s = new SharedState('t.define.symbol', { user: {} as Box });
		const key = Symbol('k');
		expect_not_plain(() => ((s.current.user as Record<symbol, unknown>)[key] = 1));
		expect(Object.getOwnPropertySymbols((raw('t.define.symbol') as { user: object }).user)).toEqual(
			[]
		);
	});

	it('array length and index writes still work after the define checks', () => {
		const s = new SharedState('t.define.array', { items: ['a', 'b', 'c'] });
		s.current.items.length = 1;
		s.current.items[0] = 'z';
		Object.defineProperty(s.current.items, 0, { value: 'y' });
		expect(raw('t.define.array')).toEqual({ items: ['y'] });
	});
});
