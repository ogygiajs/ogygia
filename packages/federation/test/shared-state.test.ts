// The SharedState MEMBRANE: only inert, devalue-representable data enters the page store —
// two builds' svelte runtimes must never see each other's live values. Reactive proxies
// degrade to snapshots; functions/class instances throw AT THE WRITE SITE.
import { types } from 'node:util';
import { describe, it, expect, vi } from 'vitest';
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
	set(v: unknown): void;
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
		const s = new SharedState(name, {
			byId: new Map<Box, Box>([[{ k: 1 }, { v: 1 }]])
		});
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
		const s = new SharedState('t.read.descriptor', {
			user: { profile: {} as Box }
		});
		const profile = Object.getOwnPropertyDescriptor(s.current.user, 'profile')!.value as Box;
		expect_not_plain(() => (profile.fn = () => 1));
		expect_store_plain('t.read.descriptor');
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
		expect(raw('t.read.identity')).toEqual({
			byId: new Map(),
			tags: new Set()
		});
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
		const s = new SharedState('t.trust.create', {
			a: { n: 1 } as Box,
			b: null as unknown
		});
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

type Combine = 'union' | 'symmetricDifference' | 'intersection' | 'difference';

/** Calls the Set method `how` on `set` with `other`. */
function combine(set: Set<unknown>, how: Combine, other: Set<unknown>): Set<unknown> {
	return (set[how] as (o: Set<unknown>) => Set<unknown>).call(set, other);
}

describe('SharedState trusts only what is in its store', () => {
	it.each([
		['union', 'assigned'],
		['union', 'pushed'],
		['symmetricDifference', 'assigned'],
		['symmetricDifference', 'pushed']
	] as const)('the %s result holding a function throws when %s', (how, stored) => {
		const name = `t.store.fn.${how}.${stored}`;
		const s = new SharedState(name, {
			holder: { st: new Set<unknown>([{ n: 1 }]) },
			keep: null as unknown,
			l: [] as unknown[]
		});
		const result = combine(s.current.holder.st, how, new Set<unknown>([() => 1, new Cart()]));
		expect_not_plain(() =>
			stored === 'assigned' ? (s.current.keep = result) : s.current.l.push(result)
		);
		expect_store_plain(name);
	});

	it.each([
		['union', 'assigned'],
		['union', 'pushed'],
		['symmetricDifference', 'assigned'],
		['symmetricDifference', 'pushed']
	] as const)('the %s result is stored as a copy when %s', (how, stored) => {
		const name = `t.store.live.${how}.${stored}`;
		const s = new SharedState(name, {
			holder: { st: new Set<unknown>() },
			keep: null as unknown,
			l: [] as unknown[]
		});
		const src = { name: 'a' };
		const result = combine(s.current.holder.st, how, new Set<unknown>([src]));
		if (stored === 'assigned') s.current.keep = result;
		else s.current.l.push(result);
		src.name = 'LEAK';
		const value = raw(name) as { keep: Set<Box> | null; l: Set<Box>[] };
		const kept = stored === 'assigned' ? value.keep! : value.l[0]!;
		expect([...kept]).toEqual([{ name: 'a' }]);
	});

	it.each([
		['intersection', 'assigned'],
		['intersection', 'pushed'],
		['difference', 'assigned'],
		['difference', 'pushed']
	] as const)('the %s result is stored as a copy when %s', (how, stored) => {
		const name = `t.store.copy.${how}.${stored}`;
		const s = new SharedState(name, {
			holder: { st: new Set<Box>([{ n: 1 }]) },
			keep: null as unknown,
			l: [] as unknown[]
		});
		const st = s.current.holder.st as Set<unknown>;
		const result = combine(st, how, how === 'intersection' ? st : new Set());
		if (stored === 'assigned') s.current.keep = result;
		else s.current.l.push(result);
		for (const member of s.current.holder.st) member.n = 2;
		const value = raw(name) as {
			holder: { st: Set<Box> };
			keep: Set<Box> | null;
			l: Set<Box>[];
		};
		const kept = stored === 'assigned' ? value.keep! : value.l[0]!;
		expect([...kept]).toEqual([{ n: 1 }]);
		expect([...value.holder.st]).toEqual([{ n: 2 }]);
	});

	it.each(['union', 'symmetricDifference', 'intersection', 'difference'] as const)(
		'adding to the %s result publishes nothing and changes nothing in the store',
		async (how) => {
			const name = `t.store.fresh.${how}`;
			const s = new SharedState(name, {
				holder: { st: new Set<unknown>(['a']) }
			});
			const before = version(name);
			const result = combine(s.current.holder.st, how, new Set<unknown>(['a']));
			result.add(() => 1);
			await Promise.resolve();
			expect(version(name)).toBe(before);
			expect(raw(name)).toEqual({ holder: { st: new Set(['a']) } });
		}
	);

	it('members a union hands back from the store are still the state', () => {
		const s = new SharedState('t.store.members', {
			holder: { st: new Set<Box>([{ n: 1 }]) }
		});
		const result = combine(s.current.holder.st as Set<unknown>, 'union', new Set());
		const [member] = [...result] as Box[];
		expect_not_plain(() => (member!.fn = () => 1));
		expect_store_plain('t.store.members');
	});

	it.skipIf(!('getOrInsert' in Map.prototype))(
		'Map#getOrInsert of a function throws at the write site',
		() => {
			const s = new SharedState('t.store.upsert', {
				byId: new Map<string, unknown>()
			});
			const m = s.current.byId as Map<string, unknown> & {
				getOrInsert(k: string, v: unknown): unknown;
			};
			expect_not_plain(() => m.getOrInsert('a', () => 1));
			expect(raw('t.store.upsert')).toEqual({ byId: new Map() });
		}
	);

	it.skipIf(!('getOrInsertComputed' in Map.prototype))(
		'Map#getOrInsertComputed of a function throws at the write site',
		() => {
			const s = new SharedState('t.store.upsert.computed', {
				byId: new Map<string, unknown>()
			});
			const m = s.current.byId as Map<string, unknown> & {
				getOrInsertComputed(k: string, f: (k: string) => unknown): unknown;
			};
			expect_not_plain(() => m.getOrInsertComputed('a', () => () => 1));
			expect(raw('t.store.upsert.computed')).toEqual({ byId: new Map() });
		}
	);

	it("an object's prototype read through the state is stored as a copy, not the prototype", () => {
		const s = new SharedState('t.store.proto', {
			o: { n: 1 } as Box,
			x: null as unknown
		});
		s.current.x = (s.current.o as { __proto__: unknown }).__proto__;
		expect((raw('t.store.proto') as { x: unknown }).x).not.toBe(Object.prototype);
	});

	it("an array's inherited unscopables object is not the state", async () => {
		const s = new SharedState('t.store.unscopables', {
			items: [] as unknown[]
		});
		const before = version('t.store.unscopables');
		const inherited = (s.current.items as unknown as Record<symbol, Box>)[Symbol.unscopables]!;
		expect(types.isProxy(inherited)).toBe(false);
		await Promise.resolve();
		expect(version('t.store.unscopables')).toBe(before);
	});
});

describe('SharedState keeps nested objects extensible', () => {
	it('Object.preventExtensions on a nested object throws before it changes anything', () => {
		const s = new SharedState('t.extensible', { o: { n: 1 } as Box });
		expect_not_plain(() => Object.preventExtensions(s.current.o));
		expect(Object.isExtensible((raw('t.extensible') as { o: object }).o)).toBe(true);
	});
});

describe("the vanilla door's get() is a frozen plain copy", () => {
	it('structuredClone of get() works', () => {
		new SharedState('t.vanilla.clone', {
			items: ['a'],
			byId: new Map([['a', { n: 1 }]])
		});
		expect(structuredClone(door('t.vanilla.clone').get())).toEqual({
			items: ['a'],
			byId: new Map([['a', { n: 1 }]])
		});
	});

	it.each([
		['a field', (v: Box) => ((v.user as Box).name = 'b')],
		['a push', (v: Box) => (v.items as unknown[]).push('b')],
		['Map#set', (v: Box) => (v.byId as Map<string, unknown>).set('b', 1)],
		['Set#add', (v: Box) => (v.tags as Set<unknown>).add('b')],
		['Date#setTime', (v: Box) => (v.when as Date).setTime(5)]
	])('%s written to get() throws and changes nothing', async (how, write) => {
		const name = `t.vanilla.frozen.${how}`;
		new SharedState(name, {
			user: { name: 'a' },
			items: ['a'],
			byId: new Map<string, unknown>(),
			tags: new Set<unknown>(),
			when: new Date(0)
		});
		const before = version(name);
		const value = door(name).get() as Box;
		expect(() => write(value)).toThrow(TypeError);
		await Promise.resolve();
		expect(raw(name)).toEqual({
			user: { name: 'a' },
			items: ['a'],
			byId: new Map(),
			tags: new Set(),
			when: new Date(0)
		});
		expect(version(name)).toBe(before);
		expect(door(name).get()).toEqual(raw(name));
	});

	it('get() is not the store: a later write to the state does not show in an old copy', () => {
		const s = new SharedState('t.vanilla.detached', { items: ['a'] });
		const old = door('t.vanilla.detached').get();
		s.current.items.push('b');
		expect(old).toEqual({ items: ['a'] });
		expect(door('t.vanilla.detached').get()).toEqual({ items: ['a', 'b'] });
	});

	it('set() still publishes, and a subscriber receives a frozen plain copy', () => {
		new SharedState('t.vanilla.set', { items: [] as string[] });
		const handle = door('t.vanilla.set');
		let seen: unknown;
		const stop = handle.subscribe((v) => (seen = v));
		const before = version('t.vanilla.set');
		handle.set({ items: ['a'] });
		stop();
		expect(version('t.vanilla.set')).toBe(before + 1);
		expect(seen).toEqual({ items: ['a'] });
		expect(Object.isFrozen(seen)).toBe(true);
		expect(Object.isFrozen((seen as { items: string[] }).items)).toBe(true);
		expect(structuredClone(seen)).toEqual({ items: ['a'] });
	});
});

describe('SharedState runs only the listed Map, Set, Date and RegExp methods on the store', () => {
	it('a getter defined on a Map through __defineGetter__ throws at the write site', () => {
		const s = new SharedState('t.methods.getter', {
			byId: new Map<string, number>()
		});
		const m = s.current.byId as unknown as {
			__defineGetter__(k: string, f: () => unknown): void;
		};
		expect_not_plain(() => m.__defineGetter__('x', () => 1));
		expect(Object.getOwnPropertyNames((raw('t.methods.getter') as { byId: object }).byId)).toEqual(
			[]
		);
	});

	it('reading a Date or RegExp in shared state publishes nothing, and a setter publishes', async () => {
		const s = new SharedState('t.methods.date', { when: new Date(0), re: /a/ });
		const before = version('t.methods.date');
		s.current.when.getTime();
		s.current.when.toISOString();
		s.current.re.test('a');
		await Promise.resolve();
		expect(version('t.methods.date')).toBe(before);
		s.current.when.setTime(5);
		await Promise.resolve();
		expect(version('t.methods.date')).toBe(before + 1);
		expect((raw('t.methods.date') as { when: Date }).when.getTime()).toBe(5);
	});

	it('deleting a key a Map does not hold publishes nothing', async () => {
		const s = new SharedState('t.methods.delete', {
			byId: new Map([['a', 1]])
		});
		const before = version('t.methods.delete');
		s.current.byId.delete('z');
		await Promise.resolve();
		expect(version('t.methods.delete')).toBe(before);
	});
});

describe("the vanilla door's get() with binary data", () => {
	it('get() of a state holding a typed array returns a copy', () => {
		new SharedState('t.vanilla.bytes', { bytes: new Uint8Array([1, 2]) });
		const value = door('t.vanilla.bytes').get() as { bytes: Uint8Array };
		expect([...value.bytes]).toEqual([1, 2]);
		expect(Object.isFrozen(value)).toBe(true);
	});
});

/** Runs `body` with `proto[key]` replaced by a wrapper that calls the original, as instrumentation does. */
function with_patched(proto: object, key: string, body: () => void): void {
	const original = Reflect.get(proto, key) as (...a: unknown[]) => unknown;
	Object.defineProperty(proto, key, {
		value: function (this: unknown, ...a: unknown[]) {
			return original.apply(this, a);
		},
		writable: true,
		configurable: true
	});
	try {
		body();
	} finally {
		Object.defineProperty(proto, key, { value: original, writable: true, configurable: true });
	}
}

describe('SharedState with built-in methods patched after it loaded', () => {
	it('a patched Map#delete still deletes from the stored map', () => {
		const s = new SharedState('t.patched.delete', { byId: new Map([['a', 1]]) });
		with_patched(Map.prototype, 'delete', () => {
			expect(s.current.byId.delete('a')).toBe(true);
		});
		expect(raw('t.patched.delete')).toEqual({ byId: new Map() });
	});

	it('a patched Array#push still checks every argument before it changes anything', () => {
		const s = new SharedState('t.patched.push', { items: ['a'] as unknown[] });
		with_patched(Array.prototype, 'push', () => {
			expect_not_plain(() => s.current.items.push('b', () => 1));
		});
		expect(raw('t.patched.push')).toEqual({ items: ['a'] });
	});
});

describe('SharedState Map and Set methods that clear, compare or remove', () => {
	it('Map#clear empties the stored map and publishes, and clearing an empty map publishes nothing', async () => {
		const s = new SharedState('t.keyed.clear', { byId: new Map([['a', 1]]) });
		const before = version('t.keyed.clear');
		s.current.byId.clear();
		await Promise.resolve();
		expect(version('t.keyed.clear')).toBe(before + 1);
		expect(raw('t.keyed.clear')).toEqual({ byId: new Map() });
		s.current.byId.clear();
		await Promise.resolve();
		expect(version('t.keyed.clear')).toBe(before + 1);
	});

	it('Set#isSubsetOf compares with another set in the state, and with a set of your own', () => {
		const s = new SharedState('t.keyed.compare', {
			a: new Set(['x']),
			b: new Set(['x', 'y'])
		});
		expect(s.current.a.isSubsetOf(s.current.b)).toBe(true);
		expect(s.current.b.isSubsetOf(s.current.a)).toBe(false);
		expect(s.current.a.isSubsetOf(new Set(['x', 'z']))).toBe(true);
	});

	it('objects spliced out of a list are still checked, and the removed list is your own', () => {
		const s = new SharedState('t.keyed.splice', { lines: [{ n: 1 }, { n: 2 }] as Box[] });
		const removed = s.current.lines.splice(0, 1);
		expect_not_plain(() => (removed[0]!.fn = () => 1));
		(removed as unknown[]).push(() => 1);
		expect(raw('t.keyed.splice')).toEqual({ lines: [{ n: 2 }] });
	});
});

/** A set-like of your own: answers `size` and `has` as told, yields `yields` from `keys()`, and
 *  keeps every value its `has` and `keys` are handed. */
function set_like(size: number, has: boolean, yields: unknown[] = []) {
	const received: unknown[] = [];
	return {
		received,
		other: {
			get size() {
				return size;
			},
			has(v: unknown) {
				received.push(v);
				return has;
			},
			keys() {
				return yields.values();
			}
		}
	};
}

type Compare = 'isSubsetOf' | 'isSupersetOf' | 'isDisjointFrom' | Combine;

describe('a set-like passed to a Set method in shared state sees only the state', () => {
	it.each([
		['isSubsetOf', 9],
		['isDisjointFrom', 9],
		['isSupersetOf', 1],
		['intersection', 9],
		['difference', 9],
		['union', 9],
		['symmetricDifference', 9]
	] as const)(
		'%s hands the set-like the state, so a function written through it throws',
		(how: Compare, size) => {
			const name = `t.setlike.${how}`;
			const s = new SharedState(name, { st: new Set<Box>([{ n: 1 }]) });
			const stored = [...(raw(name) as { st: Set<Box> }).st];
			const { received, other } = set_like(size, true);
			(s.current.st[how] as (o: unknown) => unknown)(other);
			for (const v of received) {
				expect(stored).not.toContain(v);
				expect_not_plain(() => ((v as Box).fn = () => 1));
			}
			expect_store_plain(name);
		}
	);

	it('isSupersetOf, intersection and difference find the members a set of your own got from the state', () => {
		const s = new SharedState('t.setlike.members', { st: new Set<Box>([{ n: 1 }, { n: 2 }]) });
		const mine = new Set<unknown>(s.current.st);
		const st = s.current.st as Set<unknown>;
		expect(st.isSupersetOf(mine)).toBe(true);
		expect(st.intersection(mine).size).toBe(2);
		expect(st.difference(mine).size).toBe(0);
		expect(st.isDisjointFrom(mine)).toBe(false);
	});
});

describe('a write that changes nothing publishes nothing', () => {
	it('Set#add of a member the set already holds publishes nothing', async () => {
		const s = new SharedState('t.noop.add', { st: new Set<unknown>(['a', { n: 1 }]) });
		const before = version('t.noop.add');
		const [, member] = [...s.current.st];
		s.current.st.add('a');
		s.current.st.add(member);
		await Promise.resolve();
		expect(version('t.noop.add')).toBe(before);
		expect((raw('t.noop.add') as { st: Set<unknown> }).st.size).toBe(2);
	});

	it('Map#set of the value a key already holds publishes nothing', async () => {
		const s = new SharedState('t.noop.set', {
			m: new Map<string, unknown>([
				['a', 1],
				['b', { n: 1 }]
			])
		});
		const before = version('t.noop.set');
		s.current.m.set('a', 1);
		s.current.m.set('b', s.current.m.get('b'));
		await Promise.resolve();
		expect(version('t.noop.set')).toBe(before);
		s.current.m.set('a', 2);
		await Promise.resolve();
		expect(version('t.noop.set')).toBe(before + 1);
	});
});

describe("the vanilla door's get() with a RegExp", () => {
	it('a global RegExp in get() still runs test and exec', () => {
		new SharedState('t.vanilla.regexp', { re: /a/g });
		const { re } = door('t.vanilla.regexp').get() as { re: RegExp };
		expect(re.test('aa')).toBe(true);
		expect(re.exec('aa')?.index).toBe(1);
		expect(Object.isExtensible(re)).toBe(false);
		const compile = Reflect.get(re, 'compile') as (this: RegExp, p: string) => void;
		expect(() => compile.call(re, 'b')).toThrow(TypeError);
	});
});

describe('the membrane answers every Map and Set method with its own code', () => {
	it.each([
		['Map', Map.prototype],
		['Set', Set.prototype]
	] as const)(
		'every %s method the runtime has is the membrane’s, not the built-in',
		(kind, proto) => {
			const s = new SharedState(`t.own.${kind}`, { v: kind === 'Map' ? new Map() : new Set() });
			const value = s.current.v as unknown as Record<PropertyKey, unknown>;
			for (const key of Reflect.ownKeys(proto)) {
				const d = Object.getOwnPropertyDescriptor(proto, key)!;
				if (key === 'constructor' || typeof d.value !== 'function') continue;
				expect(typeof value[key], String(key)).toBe('function');
				expect(value[key], String(key)).not.toBe(d.value);
			}
			expect(value.size).toBe(0);
		}
	);

	it('a built-in Map method called on the state throws a TypeError and never reaches the store', () => {
		const s = new SharedState('t.own.native', { m: new Map([['a', { n: 1 }]]) });
		const get = Reflect.get(Map.prototype, 'get') as (this: unknown, k: string) => unknown;
		expect(() => get.call(s.current.m, 'a')).toThrow(TypeError);
		expect(Object.prototype.toString.call(s.current.m)).toBe('[object Map]');
	});

	it("a stored Map's method called on another value throws a TypeError", () => {
		const s = new SharedState('t.own.receiver', { m: new Map([['a', 1]]), st: new Set(['a']) });
		const get = Reflect.get(s.current.m, 'get') as (this: unknown, k: string) => unknown;
		expect(() => get.call(new Map([['a', 1]]), 'a')).toThrow(TypeError);
		expect(() => get.call(s.current.st, 'a')).toThrow(TypeError);
	});

	it.each<[string, unknown, ErrorConstructor]>([
		['a number', 1, TypeError],
		[
			'a size that is not a number',
			{ size: 'x', has: () => true, keys: () => [].values() },
			TypeError
		],
		['a negative size', { size: -1, has: () => true, keys: () => [].values() }, RangeError],
		['a has that is not a function', { size: 1, has: 1, keys: () => [].values() }, TypeError],
		['a keys that is not a function', { size: 1, has: () => true, keys: 1 }, TypeError],
		['keys() that returns no iterator', { size: 0, has: () => true, keys: () => 1 }, TypeError],
		[
			'an iterator result that is not an object',
			{ size: 0, has: () => true, keys: () => ({ next: () => 1 }) },
			TypeError
		]
	])('a Set method given %s throws as the built-in does', (_, other, kind) => {
		const s = new SharedState(`t.own.setlike.${_}`, { st: new Set(['a']) });
		expect(() => (s.current.st.union as (o: unknown) => unknown)(other)).toThrow(kind);
	});

	it("isSupersetOf stops early and closes the set-like's iterator, and a close that answers no object throws", () => {
		const s = new SharedState('t.own.close', { st: new Set(['a']) });
		let closed = 0;
		const other = (answer: unknown) => ({
			size: 1,
			has: () => true,
			keys: () => ({
				next: () => ({ value: 'z', done: false }),
				return: () => (closed++, answer)
			})
		});
		expect(s.current.st.isSupersetOf(other({}) as unknown as Set<string>)).toBe(false);
		expect(closed).toBe(1);
		expect(() => s.current.st.isSupersetOf(other(1) as unknown as Set<string>)).toThrow(TypeError);
	});

	it('forEach with a callback that is not a function throws a TypeError', () => {
		const s = new SharedState('t.own.foreach', { m: new Map([['a', 1]]), st: new Set(['a']) });
		expect(() => (s.current.m.forEach as (f: unknown) => void)(1)).toThrow(TypeError);
		expect(() => (s.current.st.forEach as (f: unknown) => void)(1)).toThrow(TypeError);
	});
});

describe('Map#getOrInsert on a key the map holds', () => {
	it.skipIf(!('getOrInsert' in Map.prototype))(
		'returns the stored value without checking the default, as the built-in does',
		async () => {
			const s = new SharedState('t.upsert.held', {
				byId: new Map<string, unknown>([['a', { n: 1 }]])
			});
			const m = s.current.byId as Map<string, unknown> & {
				getOrInsert(k: string, v: unknown): unknown;
			};
			const before = version('t.upsert.held');
			const held = m.getOrInsert('a', () => 1);
			expect(held).toBe(m.get('a'));
			expect_not_plain(() => ((held as Box).fn = () => 1));
			await Promise.resolve();
			expect(version('t.upsert.held')).toBe(before);
			expect(raw('t.upsert.held')).toEqual({ byId: new Map([['a', { n: 1 }]]) });
		}
	);
});

describe('RegExp#compile in shared state', () => {
	it('compiles from another RegExp in the state as from that pattern', async () => {
		const s = new SharedState('t.regexp.compile', { a: /ab/g, b: /xy/i });
		const before = version('t.regexp.compile');
		(s.current.a as unknown as { compile(pattern: RegExp): RegExp }).compile(s.current.b);
		const { a } = raw('t.regexp.compile') as { a: RegExp };
		expect([a.source, a.flags]).toEqual(['xy', 'i']);
		await Promise.resolve();
		expect(version('t.regexp.compile')).toBe(before + 1);
	});
});

describe('a write to an array or object that changes nothing publishes nothing', () => {
	it.each<[string, (v: { list: unknown[]; o: Box }) => unknown]>([
		['push() with no arguments', (v) => v.list.push()],
		['unshift() with no arguments', (v) => v.list.unshift()],
		['splice(0, 0)', (v) => v.list.splice(0, 0)],
		['fill() with the value every slot holds', (v) => v.list.fill(1)],
		['delete of a key the object does not hold', (v) => delete v.o.missing],
		['o.y = o.y', (v) => Reflect.set(v.o, 'y', v.o.y)],
		['o.x = o.x, an object', (v) => Reflect.set(v.o, 'x', v.o.x)],
		['list.length = list.length', (v) => Reflect.set(v.list, 'length', v.list.length)]
	])('%s publishes nothing', async (how, write) => {
		const name = `t.noop.plain.${how}`;
		const s = new SharedState(name, { list: [1, 1], o: { x: { n: 1 }, y: 2 } as Box });
		const before = version(name);
		write(s.current);
		await Promise.resolve();
		expect(version(name)).toBe(before);
		expect(raw(name)).toEqual({ list: [1, 1], o: { x: { n: 1 }, y: 2 } });
	});

	it('a write that changes something still publishes', async () => {
		const s = new SharedState('t.noop.plain.changed', { list: [1], o: { y: 2 } as Box });
		const before = version('t.noop.plain.changed');
		s.current.o.y = 3;
		await Promise.resolve();
		expect(version('t.noop.plain.changed')).toBe(before + 1);
		delete s.current.o.y;
		s.current.list.splice(0, 1);
		await Promise.resolve();
		expect(version('t.noop.plain.changed')).toBe(before + 2);
	});
});

/** Every object the page store holds under `name`, walked on the raw store. */
function raw_objects(name: string, into = new Set<object>()): Set<object> {
	const walk = (v: unknown): void => {
		if (v === null || typeof v !== 'object' || into.has(v)) return;
		into.add(v);
		if (v instanceof Map) {
			for (const [k, x] of v) {
				walk(k);
				walk(x);
			}
		} else if (v instanceof Set) for (const x of v) walk(x);
		for (const k of Reflect.ownKeys(v)) walk(Object.getOwnPropertyDescriptor(v, k)!.value);
	};
	walk(raw(name));
	return into;
}

/** Defines `key` on `owner` as `d` while `body` runs, then puts back what was there. */
function with_defined(owner: object, key: PropertyKey, d: PropertyDescriptor, body: () => void) {
	const was = Object.getOwnPropertyDescriptor(owner, key);
	Object.defineProperty(owner, key, { configurable: true, ...d });
	try {
		body();
	} finally {
		if (was) Object.defineProperty(owner, key, was);
		else Reflect.deleteProperty(owner, key);
	}
}

type Patch = (seen: unknown[], body: () => void) => void;

/** Wraps the method at `owner[key]` so it records its `this` and arguments. */
function spying(owner: object, key: PropertyKey): Patch {
	return (seen, body) => {
		const original = Reflect.get(owner, key) as (...a: unknown[]) => unknown;
		const apply = Reflect.apply;
		with_defined(
			owner,
			key,
			{
				writable: true,
				value: function (this: unknown, ...a: unknown[]) {
					seen.push(this, ...a);
					return apply(original, this, a);
				}
			},
			body
		);
	};
}

/** Wraps the getter at `owner[key]` so it records its `this`. */
function spying_getter(owner: object, key: PropertyKey): Patch {
	return (seen, body) => {
		const was = Object.getOwnPropertyDescriptor(owner, key);
		const original = was && (Reflect.get(was, 'get') as (() => unknown) | undefined);
		with_defined(
			owner,
			key,
			{
				get(this: unknown) {
					seen.push(this);
					return original ? Reflect.apply(original, this, []) : undefined;
				}
			},
			body
		);
	};
}

interface Patched {
	o: Box;
	list: unknown[];
	m: Map<string, unknown>;
	st: Set<unknown>;
	d: Date;
	r: RegExp;
	u8: Uint8Array;
	buf: ArrayBuffer;
	view: Int16Array;
	dv: DataView;
}

/** A fresh value of every kind `touch_everything` reads and writes. */
function patched(): Patched {
	const buf = new ArrayBuffer(8);
	return {
		o: { x: { n: 1 } },
		list: [{ n: 1 }, { n: 2 }],
		m: new Map([['a', { n: 1 }]]),
		st: new Set<unknown>(['a', { n: 1 }]),
		d: new Date(0),
		r: /a/g,
		u8: new Uint8Array([1, 2, 3]),
		buf,
		view: new Int16Array(buf, 2, 2),
		dv: new DataView(buf, 0, 6)
	};
}

/** Reads and writes every kind of value the state holds, each in its own try. */
function touch_everything(s: SharedState<Patched>): void {
	const steps: ((v: Patched) => unknown)[] = [
		(v) => v.o.x,
		(v) => (v.o as { og_probe?: unknown }).og_probe,
		(v) => v.o.hasOwnProperty('x'),
		(v) => Object.keys(v.o),
		(v) => 'x' in v.o,
		(v) => Object.getPrototypeOf(v.o),
		(v) => Object.isExtensible(v.o),
		(v) => (v.o.y = { n: 6 }),
		(v) => delete v.o.y,
		(v) => v.list.push({ n: 3 }),
		(v) => v.list.unshift({ n: 4 }),
		(v) => v.list.splice(0, 1),
		(v) => v.list.fill({ n: 5 }, 1, 2),
		(v) => v.list.slice(0, 1),
		(v) => v.m.get('a'),
		(v) => v.m.set('b', { n: 2 }),
		(v) => [...v.m],
		(v) => v.st.has('a'),
		(v) => v.st.add('b'),
		(v) => [...v.st],
		(v) => v.d.getTime(),
		(v) => v.d.setTime(5),
		(v) => v.d.toJSON(),
		(v) => String(v.d),
		(v) => v.r.test('a'),
		(v) => v.r.exec('a'),
		(v) => v.r.flags,
		(v) => v.r.source,
		(v) => 'a'.replace(v.r, 'b'),
		(v) => 'a,b'.split(v.r),
		(v) => (v.d as { og_probe?: unknown }).og_probe,
		(v) => (v.r as { og_probe?: unknown }).og_probe,
		(v) => [v.u8.length, v.u8.byteLength, v.u8.byteOffset, v.u8.buffer],
		(v) => Object.prototype.toString.call(v.u8),
		(v) => v.u8[0],
		(v) => (v.u8[0] = 9),
		(v) => v.u8.at(-1),
		(v) => v.u8.includes(2),
		(v) => v.u8.join('-'),
		(v) => v.u8.map((x) => x + 1),
		(v) => v.u8.set([7], 1),
		(v) => v.u8.fill(4, 0, 1),
		(v) => v.u8.sort(),
		(v) => v.u8.subarray(1)[0],
		(v) => (v.u8.subarray(1)[0] = 6),
		(v) => v.u8.slice(0, 2),
		(v) => [...v.u8],
		(v) => (v.u8 as { og_probe?: unknown }).og_probe,
		(v) => [v.buf.byteLength, v.buf.maxByteLength, v.buf.resizable, v.buf.detached],
		(v) => v.buf.slice(0, 2),
		(v) => (v.view[1] = 3),
		(v) => [v.view.length, v.view.buffer],
		(v) => [v.dv.byteLength, v.dv.byteOffset, v.dv.buffer],
		(v) => v.dv.getUint8(0),
		(v) => v.dv.setUint16(2, 258),
		(v) => (v.dv as { og_probe?: unknown }).og_probe
	];
	for (const step of steps) {
		try {
			step(s.current);
			// oxlint-disable-next-line ogygia/no-silent-failures -- a patched built-in may make a step throw; what the test checks is what the patch received
		} catch {}
	}
}

/** A recording patch on every method and getter `protos` define, each its own case. */
function every_member(label: string, protos: object[]): [string, Patch][] {
	const out: [string, Patch][] = [];
	for (const proto of protos) {
		for (const key of Reflect.ownKeys(proto)) {
			const d = Object.getOwnPropertyDescriptor(proto, key)!;
			if (key === 'constructor') continue;
			if (typeof d.value === 'function') out.push([`${label}.${String(key)}`, spying(proto, key)]);
			else if (d.get) out.push([`the ${label}.${String(key)} getter`, spying_getter(proto, key)]);
		}
	}
	return out;
}

const TYPED_PROTO = Object.getPrototypeOf(Uint8Array.prototype) as object;

describe('built-ins page code patches after ogygia loads never receive the raw store', () => {
	const own = (key: PropertyKey): Patch => spying(Object.prototype, key);
	it.each<[string, Patch]>([
		[
			'a getter added to Object.prototype',
			(seen, body) =>
				with_defined(
					Object.prototype,
					'og_probe',
					{
						get(this: unknown) {
							seen.push(this);
							return 1;
						}
					},
					body
				)
		],
		...(['has', 'ownKeys', 'set', 'getPrototypeOf', 'isExtensible'] as const).map(
			(trap): [string, Patch] => [
				`a proxy trap named ${trap} added to Object.prototype`,
				(seen, body) =>
					with_defined(
						Object.prototype,
						trap,
						{
							writable: true,
							value: (...a: unknown[]) => {
								seen.push(...a);
								return Reflect.apply(Reflect[trap] as (...x: unknown[]) => unknown, undefined, a);
							}
						},
						body
					)
			]
		),
		['Function.prototype.call', spying(Function.prototype, 'call')],
		['Function.prototype.apply', spying(Function.prototype, 'apply')],
		['Reflect.apply', spying(Reflect, 'apply')],
		['Reflect.get', spying(Reflect, 'get')],
		['Reflect.defineProperty', spying(Reflect, 'defineProperty')],
		['Reflect.deleteProperty', spying(Reflect, 'deleteProperty')],
		['Reflect.getOwnPropertyDescriptor', spying(Reflect, 'getOwnPropertyDescriptor')],
		['Reflect.getPrototypeOf', spying(Reflect, 'getPrototypeOf')],
		['Object.hasOwn', spying(Object, 'hasOwn')],
		['Object.prototype.hasOwnProperty', own('hasOwnProperty')],
		['Map.prototype.get (the page store lookup)', spying(Map.prototype, 'get')],
		['WeakMap.prototype.get', spying(WeakMap.prototype, 'get')],
		['WeakMap.prototype.set', spying(WeakMap.prototype, 'set')],
		['Array.isArray', spying(Array, 'isArray')],
		[
			'the global Proxy',
			(seen, body) => {
				const Original = Proxy;
				with_defined(
					globalThis,
					'Proxy',
					{
						writable: true,
						value: function (target: object, handler: ProxyHandler<object>) {
							seen.push(target);
							return new Original(target, handler);
						}
					},
					body
				);
			}
		],
		['Map[Symbol.hasInstance]', spying(Map, Symbol.hasInstance)],
		['Set[Symbol.hasInstance]', spying(Set, Symbol.hasInstance)],
		['Date[Symbol.hasInstance]', spying(Date, Symbol.hasInstance)],
		['RegExp[Symbol.hasInstance]', spying(RegExp, Symbol.hasInstance)],
		['RegExp.prototype.exec', spying(RegExp.prototype, 'exec')],
		['the RegExp.prototype.flags getter', spying_getter(RegExp.prototype, 'flags')],
		['the RegExp.prototype.global getter', spying_getter(RegExp.prototype, 'global')],
		['Date.prototype.toISOString', spying(Date.prototype, 'toISOString')],
		['Date.prototype.valueOf', spying(Date.prototype, 'valueOf')],
		[
			'the Array.prototype.constructor getter (splice species)',
			spying_getter(Array.prototype, 'constructor')
		],
		[
			'an index setter on Array.prototype (push)',
			(seen, body) =>
				with_defined(
					Array.prototype,
					'2',
					{
						set(this: unknown, v: unknown) {
							seen.push(this, v);
						}
					},
					body
				)
		],
		...every_member('TypedArray.prototype', [TYPED_PROTO]),
		...every_member('Uint8Array.prototype', [Uint8Array.prototype]),
		...every_member('Int16Array.prototype', [Int16Array.prototype]),
		...every_member('ArrayBuffer.prototype', [ArrayBuffer.prototype]),
		...every_member('DataView.prototype', [DataView.prototype])
	])('%s', (how, patch) => {
		const name = `t.patched.after.${how}`;
		const s = new SharedState<Patched>(name, patched());
		const g = globalThis as Record<symbol, { map: Map<string, object> }>;
		const page = g[Symbol.for('ogygia.shared')].map;
		const stored = raw_objects(name, new Set<object>([page, page.get(name)!]));
		const seen: unknown[] = [];
		patch(seen, () => touch_everything(s));
		raw_objects(name, stored);
		const leaked = seen.filter((v) => typeof v === 'object' && v !== null && stored.has(v));
		expect(leaked).toEqual([]);
		expect_store_plain(name);
	});

	it('an index setter on Array.prototype does not swallow a push or an unshift', () => {
		const s = new SharedState('t.patched.after.index', { list: ['a', 'b'] as unknown[] });
		with_defined(Array.prototype, '2', { set() {} }, () => {
			s.current.list.push('c');
		});
		with_defined(Array.prototype, '3', { set() {} }, () => {
			s.current.list.unshift('z');
		});
		expect(raw('t.patched.after.index')).toEqual({ list: ['z', 'a', 'b', 'c'] });
	});
});

describe('Set methods that stop early or change nothing', () => {
	it("isDisjointFrom stops at a shared member and closes the set-like's iterator", () => {
		const s = new SharedState('t.set.disjoint.close', { st: new Set(['a', 'b']) });
		let closed = 0;
		const other = {
			size: 1,
			has: () => false,
			keys: () => ({
				next: () => ({ value: 'a', done: false }),
				return: () => (closed++, {})
			})
		};
		expect(s.current.st.isDisjointFrom(other as unknown as Set<string>)).toBe(false);
		expect(closed).toBe(1);
	});

	it('Set#clear empties the stored set and publishes, and clearing an empty set publishes nothing', async () => {
		const s = new SharedState('t.set.clear', { st: new Set(['a']) });
		const before = version('t.set.clear');
		s.current.st.clear();
		await Promise.resolve();
		expect(version('t.set.clear')).toBe(before + 1);
		expect(raw('t.set.clear')).toEqual({ st: new Set() });
		s.current.st.clear();
		await Promise.resolve();
		expect(version('t.set.clear')).toBe(before + 1);
	});
});

/** How many publishes `write` caused, counted once its microtask has run. */
async function publishes(name: string, write: () => unknown): Promise<number> {
	const before = version(name);
	write();
	await Promise.resolve();
	return version(name) - before;
}

interface Binary {
	u8: Uint8Array;
	f64: Float64Array;
	b64: BigInt64Array;
	buf: ArrayBuffer;
	view: Int16Array;
	dv: DataView;
}

function binary(): Binary {
	const buf = new ArrayBuffer(8);
	return {
		u8: new Uint8Array([1, 2, 3]),
		f64: new Float64Array([1.5, -0]),
		b64: new BigInt64Array([1n, 2n]),
		buf,
		view: new Int16Array(buf, 2, 2),
		dv: new DataView(buf)
	};
}

describe('typed arrays, ArrayBuffer and DataView in shared state', () => {
	it('answer their length, byteLength, byteOffset and buffer', () => {
		const s = new SharedState('t.bin.getters', binary());
		const v = s.current;
		expect([v.u8.length, v.u8.byteLength, v.u8.byteOffset]).toEqual([3, 3, 0]);
		expect([v.f64.length, v.b64.length]).toEqual([2, 2]);
		expect([v.view.length, v.view.byteOffset, v.view.buffer.byteLength]).toEqual([2, 2, 8]);
		expect([v.buf.byteLength, v.dv.byteLength, v.dv.byteOffset]).toEqual([8, 8, 0]);
		expect(v.view.buffer).toBe(v.buf);
		expect(v.dv.buffer).toBe(v.buf);
		expect(Object.prototype.toString.call(v.u8)).toBe('[object Uint8Array]');
	});

	it('run their read methods', () => {
		const s = new SharedState('t.bin.reads', binary());
		const v = s.current;
		expect(v.u8.at(-1)).toBe(3);
		expect([...v.u8]).toEqual([1, 2, 3]);
		expect(Array.from(v.u8.entries())).toEqual([
			[0, 1],
			[1, 2],
			[2, 3]
		]);
		expect(v.u8.includes(2)).toBe(true);
		expect(v.u8.join('-')).toBe('1-2-3');
		expect(v.u8.map((x) => x * 2)).toEqual(new Uint8Array([2, 4, 6]));
		expect(v.f64.indexOf(1.5)).toBe(0);
		expect(Object.is(v.f64[1], -0)).toBe(true);
		expect(v.b64.reduce((a, b) => a + b, 0n)).toBe(3n);
		expect(new Uint8Array(v.buf.slice(0, 2))).toEqual(new Uint8Array([0, 0]));
		expect(v.dv.getUint8(0)).toBe(0);
	});

	it('a slice is your own copy: writing to it changes nothing and publishes nothing', async () => {
		const s = new SharedState('t.bin.slice', binary());
		const copy = s.current.u8.slice();
		expect(await publishes('t.bin.slice', () => (copy[0] = 9))).toBe(0);
		expect(s.current.u8[0]).toBe(1);
	});

	it.each<[string, (v: Binary) => unknown, Partial<Record<keyof Binary, unknown[]>>]>([
		['an index write', (v) => (v.u8[0] = 9), { u8: [9, 2, 3] }],
		['set()', (v) => v.u8.set([7, 8], 1), { u8: [1, 7, 8] }],
		['fill()', (v) => v.u8.fill(4, 0, 2), { u8: [4, 4, 3] }],
		['reverse()', (v) => v.u8.reverse(), { u8: [3, 2, 1] }],
		['sort() with a comparator', (v) => v.u8.sort((a, b) => b - a), { u8: [3, 2, 1] }],
		['copyWithin()', (v) => v.u8.copyWithin(0, 1), { u8: [2, 3, 3] }],
		[
			'a forEach callback writing through its third argument',
			(v) => v.u8.forEach((x, i, a) => (a[i] = x + 1)),
			{ u8: [2, 3, 4] }
		],
		['a BigInt64Array index write', (v) => (v.b64[0] = 5n), { b64: [5n, 2n] }],
		['a Float64Array index write of -0 over 1.5', (v) => (v.f64[0] = -0), { f64: [-0, -0] }],
		['a write through a subarray', (v) => (v.u8.subarray(1)[0] = 6), { u8: [1, 6, 3] }],
		['a DataView write', (v) => v.dv.setUint8(2, 255), { view: [255, 0] }],
		['a write through a view on the shared buffer', (v) => (v.view[1] = 3), { view: [0, 3] }]
	])('%s changes the store and publishes once', async (how, write, expected) => {
		const name = `t.bin.write.${how}`;
		const s = new SharedState(name, binary());
		expect(await publishes(name, () => write(s.current))).toBe(1);
		const now = raw(name) as Binary;
		for (const [key, values] of Object.entries(expected)) {
			expect(Array.from(now[key as keyof Binary] as Iterable<unknown>)).toEqual(values);
		}
	});

	it.each<[string, (v: Binary) => unknown]>([
		['an index write of the value it holds', (v) => (v.u8[0] = 1)],
		['set() of the bytes it holds', (v) => v.u8.set([2, 3], 1)],
		['fill() with the value every slot holds', (v) => v.u8.fill(1, 0, 1)],
		['sort() of a sorted array', (v) => v.u8.sort()],
		['a Float64Array write of -0 over -0', (v) => (v.f64[1] = -0)],
		['a DataView write of the byte it holds', (v) => v.dv.setUint8(0, 0)],
		['an out-of-range index write', (v) => (v.u8[10] = 1)],
		['reading every method that only reads', (v) => [v.u8.at(0), v.u8.join(), [...v.u8]]]
	])('%s publishes nothing', async (how, write) => {
		const name = `t.bin.noop.${how}`;
		const s = new SharedState(name, binary());
		expect(await publishes(name, () => write(s.current))).toBe(0);
		expect(stringify(raw(name))).toBe(stringify(binary()));
	});

	it('a value written to an element is converted as a plain typed array converts it', () => {
		const s = new SharedState('t.bin.coerce', binary());
		s.current.u8[0] = { valueOf: () => 7 } as unknown as number;
		s.current.u8[1] = '5' as unknown as number;
		expect(Array.from((raw('t.bin.coerce') as Binary).u8)).toEqual([7, 5, 3]);
	});

	it("transferring a stored ArrayBuffer throws the membrane error and leaves the store's bytes", () => {
		const s = new SharedState('t.bin.transfer', binary());
		expect_not_plain(() => s.current.buf.transfer());
		expect((raw('t.bin.transfer') as Binary).buf.byteLength).toBe(8);
	});
});

describe('boxed primitives, URL and URLSearchParams in shared state', () => {
	interface Boxed {
		num: number;
		str: string;
		bool: boolean;
		big: bigint;
		url: URL;
		params: URLSearchParams;
	}
	const boxed = (): Boxed =>
		({
			num: Object(1.25),
			str: Object('ab'),
			bool: Object(false),
			big: Object(2n),
			url: new URL('https://example.com/a?q=1'),
			params: new URLSearchParams('a=1&b=2')
		}) as Boxed;

	it('boxed primitives answer their own methods', () => {
		const s = new SharedState('t.boxed.reads', boxed());
		const v = s.current;
		expect(+v.num).toBe(1.25);
		expect(v.num.toFixed(1)).toBe('1.3');
		expect(v.str.toUpperCase()).toBe('AB');
		expect(`${v.str}!`).toBe('ab!');
		expect(v.str.length).toBe(2);
		expect(v.bool.valueOf()).toBe(false);
		expect(v.big.toString()).toBe('2');
	});

	it('a URL answers its getters and methods, and its searchParams are the state', () => {
		const s = new SharedState('t.url.reads', boxed());
		const v = s.current;
		expect([v.url.href, v.url.pathname, String(v.url), v.url.toJSON()]).toEqual([
			'https://example.com/a?q=1',
			'/a',
			'https://example.com/a?q=1',
			'https://example.com/a?q=1'
		]);
		expect(v.url.searchParams.get('q')).toBe('1');
		expect(v.params.get('b')).toBe('2');
		expect(v.params.size).toBe(2);
		expect([...v.params]).toEqual([
			['a', '1'],
			['b', '2']
		]);
	});

	it.each<[string, (v: Boxed) => unknown, string, string]>([
		['a URL setter', (v) => (v.url.pathname = '/b'), 'https://example.com/b?q=1', 'a=1&b=2'],
		[
			'a write through a URL’s searchParams',
			(v) => v.url.searchParams.set('q', '2'),
			'https://example.com/a?q=2',
			'a=1&b=2'
		],
		[
			'URLSearchParams#append',
			(v) => v.params.append('c', '3'),
			'https://example.com/a?q=1',
			'a=1&b=2&c=3'
		],
		['URLSearchParams#delete', (v) => v.params.delete('a'), 'https://example.com/a?q=1', 'b=2']
	])('%s changes the store and publishes once', async (how, write, href, params) => {
		const name = `t.url.write.${how}`;
		const s = new SharedState(name, boxed());
		expect(await publishes(name, () => write(s.current))).toBe(1);
		const now = raw(name) as Boxed;
		expect([now.url.href, now.params.toString()]).toEqual([href, params]);
	});

	it.each<[string, (v: Boxed) => unknown]>([
		['a URL setter to the value it holds', (v) => (v.url.pathname = '/a')],
		['URLSearchParams#set of the value it holds', (v) => v.params.set('b', '2')],
		['URLSearchParams#sort of sorted params', (v) => v.params.sort()]
	])('%s publishes nothing', async (how, write) => {
		const name = `t.url.noop.${how}`;
		const s = new SharedState(name, boxed());
		expect(await publishes(name, () => write(s.current))).toBe(0);
	});
});

describe("a RegExp's lastIndex in shared state", () => {
	it.each<[string, (r: RegExp) => unknown]>([
		['test', (r) => r.test('a')],
		['exec', (r) => r.exec('a')],
		['replace', (r) => 'a'.replace(r, 'b')],
		['match', (r) => 'a'.match(r)],
		['split', (r) => 'a'.split(r)]
	])(
		'a stored lastIndex object never reaches a patched Symbol.toPrimitive through %s',
		(_, call) => {
			for (const flags of ['', 'g', 'y']) {
				const name = `t.regexp.last.prim.${flags}.${_}`;
				const s = new SharedState(name, { r: new RegExp('a', flags) });
				(s.current.r as { lastIndex: unknown }).lastIndex = { n: 1 };
				const seen: unknown[] = [];
				spying(Object.prototype, Symbol.toPrimitive)(seen, () => {
					try {
						call(s.current.r);
						// oxlint-disable-next-line ogygia/no-silent-failures -- Object.prototype has no Symbol.toPrimitive to call through to; what the test checks is what the patch received
					} catch {}
				});
				const stored = raw_objects(name);
				expect(seen.filter((v) => stored.has(v as object))).toEqual([]);
			}
		}
	);

	it('a stored lastIndex object is coerced as a plain RegExp coerces it', () => {
		const plain = /a/;
		const global = /a/g;
		const s = new SharedState('t.regexp.last.coerce', { plain: /a/, global: /a/g });
		for (const r of [plain, global, s.current.plain, s.current.global]) {
			(r as { lastIndex: unknown }).lastIndex = { n: 1 };
		}
		expect([s.current.plain.test('a'), s.current.global.test('a')]).toEqual([
			plain.test('a'),
			global.test('a')
		]);
		expect(s.current.plain.lastIndex).toEqual(plain.lastIndex);
		expect(s.current.global.lastIndex).toBe(global.lastIndex);
	});

	it('a lastIndex a patched exec leaves on the RegExp passes the same membrane as a write', () => {
		const s = new SharedState('t.regexp.last.admit', { r: /a/g });
		const mine = { n: 1 };
		const lefts: unknown[] = [mine, () => 1, new Cart()];
		for (const left of lefts) {
			with_defined(
				RegExp.prototype,
				'exec',
				{
					writable: true,
					value(this: RegExp) {
						this.lastIndex = left as number;
						return null;
					}
				},
				() => {
					try {
						s.current.r.test('a');
						// oxlint-disable-next-line ogygia/no-silent-failures -- a function or class instance is refused with the membrane error; what the test checks is the store
					} catch {}
				}
			);
			const last = (raw('t.regexp.last.admit') as { r: RegExp }).r.lastIndex as unknown;
			expect(last).not.toBe(mine);
			expect(typeof last).not.toBe('function');
			expect(last).not.toBeInstanceOf(Cart);
		}
	});
});

describe("a URL's searchParams in shared state", () => {
	it("a patched URLSearchParams#toString never receives the stored URL's own search params", () => {
		const s = new SharedState('t.url.params.linked', {
			url: new URL('https://example.com/a?q=1')
		});
		const seen: unknown[] = [];
		spying(URLSearchParams.prototype, 'toString')(seen, () => {
			s.current.url.searchParams.set('q', '2');
			void s.current.url.href;
			s.current.url.pathname = '/b';
			void s.current.url.searchParams.get('q');
		});
		const stored = (raw('t.url.params.linked') as { url: URL }).url;
		expect(stored.href).toBe('https://example.com/b?q=2');
		expect(seen).not.toContain(stored.searchParams);
	});
});

describe("a RegExp's lastIndex moves in the store as it moves on a plain RegExp", () => {
	it.each<[string, () => RegExp, string[], (r: RegExp, input: string) => unknown]>([
		[
			'test on a global RegExp, repeated',
			() => /a/g,
			['aa', 'aa', 'aa', 'aa'],
			(r, i) => r.test(i)
		],
		['an exec loop', () => /a/g, ['aXa', 'aXa', 'aXa'], (r, i) => r.exec(i)?.index],
		['test on a sticky RegExp', () => /a/y, ['aab', 'aab', 'aab', 'aab'], (r, i) => r.test(i)],
		['a failed match, from a moved lastIndex', () => /z/g, ['ab'], (r, i) => r.test(i)],
		['test on a RegExp that is neither', () => /a/, ['aa', 'aa'], (r, i) => r.test(i)]
	])('%s', async (how, make, inputs, call) => {
		const name = `t.regexp.moves.${how}`;
		const plain = make();
		const s = new SharedState(name, { r: make() });
		if (how.startsWith('a failed match')) {
			plain.lastIndex = 1;
			s.current.r.lastIndex = 1;
			await Promise.resolve();
		}
		const want: unknown[] = [];
		const got: unknown[] = [];
		for (const input of inputs) {
			const before = plain.lastIndex;
			want.push([call(plain, input), plain.lastIndex, plain.lastIndex === before ? 0 : 1]);
			let result: unknown;
			const published = await publishes(name, () => (result = call(s.current.r, input)));
			got.push([result, (raw(name) as { r: RegExp }).r.lastIndex, published]);
		}
		expect(got).toEqual(want);
	});
});

/** [1, <hole>, 3]. */
function holed(): (number | undefined)[] {
	const list = [1, 2, 3];
	Reflect.deleteProperty(list, 1);
	return list;
}

describe('a write is a change by Object.is, as the store keeps it', () => {
	interface Numbers {
		o: { nan: number; z: number };
		list: number[];
		holes: (number | undefined)[];
		m: Map<string, number>;
	}
	const numbers = (): Numbers => ({
		o: { nan: NaN, z: 0 },
		list: [NaN, 0],
		holes: holed(),
		m: new Map([
			['nan', NaN],
			['z', 0]
		])
	});

	it.each<[string, (v: Numbers) => unknown, number, (now: Numbers) => unknown, unknown]>([
		['o.nan = NaN over NaN', (v) => (v.o.nan = NaN), 0, (n) => n.o.nan, NaN],
		['o.z = -0 over 0', (v) => (v.o.z = -0), 1, (n) => n.o.z, -0],
		['fill(NaN) over NaN', (v) => v.list.fill(NaN, 0, 1), 0, (n) => n.list[0], NaN],
		['fill(-0) over 0', (v) => v.list.fill(-0, 1), 1, (n) => n.list[1], -0],
		['fill over a hole', (v) => v.holes.fill(undefined, 1, 2), 1, (n) => 1 in n.holes, true],
		['Map#set of NaN over NaN', (v) => v.m.set('nan', NaN), 0, (n) => n.m.get('nan'), NaN],
		['Map#set of -0 over 0', (v) => v.m.set('z', -0), 1, (n) => n.m.get('z'), -0]
	])('%s', async (how, write, published, pick, stored) => {
		const name = `t.same.${how}`;
		const s = new SharedState(name, numbers());
		expect(await publishes(name, () => write(s.current))).toBe(published);
		expect(Object.is(pick(raw(name) as Numbers), stored)).toBe(true);
	});
});

describe('delete in shared state answers as delete on plain data', () => {
	it('deleting a key the object does not hold answers true and publishes nothing', async () => {
		const s = new SharedState('t.delete.missing', { o: {} as Box });
		let answer: boolean | undefined;
		expect(
			await publishes('t.delete.missing', () => (answer = Reflect.deleteProperty(s.current.o, 'x')))
		).toBe(0);
		expect(answer).toBe(true);
	});

	it('deleting a key the target refuses answers false, publishes nothing and keeps the key', async () => {
		const s = new SharedState('t.delete.refused', { list: [1] });
		let answer: boolean | undefined;
		expect(
			await publishes(
				't.delete.refused',
				() => (answer = Reflect.deleteProperty(s.current.list, 'length'))
			)
		).toBe(0);
		expect(answer).toBe(false);
		expect(Array.isArray((raw('t.delete.refused') as { list: unknown[] }).list)).toBe(true);
		expect((raw('t.delete.refused') as { list: unknown[] }).list).toHaveLength(1);
	});

	it('deleting a key the object holds answers true and publishes once', async () => {
		const s = new SharedState('t.delete.held', { o: { x: 1 } as Box });
		let answer: boolean | undefined;
		expect(
			await publishes('t.delete.held', () => (answer = Reflect.deleteProperty(s.current.o, 'x')))
		).toBe(1);
		expect(answer).toBe(true);
	});
});

describe('one write copies its values together, so a value repeated in it stays one object', () => {
	interface Lists {
		list: Box[];
		m: Map<unknown, unknown>;
	}
	const lists = (): Lists => ({ list: [{ i: 0 }], m: new Map() });

	it.each<[string, (v: Lists, o: Box) => unknown, (now: Lists) => [unknown, unknown]]>([
		['push(o, o)', (v, o) => v.list.push(o, o), (n) => [n.list[1], n.list[2]]],
		['unshift(o, o)', (v, o) => v.list.unshift(o, o), (n) => [n.list[0], n.list[1]]],
		['splice(0, 0, o, o)', (v, o) => v.list.splice(0, 0, o, o), (n) => [n.list[0], n.list[1]]],
		['fill(o)', (v, o) => v.list.fill(o).push({}), (n) => [n.list[0], n.list[0]]],
		['Map#set(o, o)', (v, o) => v.m.set(o, o), (n) => [...n.m.entries()][0] as [unknown, unknown]],
		[
			'an object written as a whole with o twice',
			(v, o) => Reflect.set(v.list, 0, { a: o, b: o }),
			(n) => [n.list[0]!.a, n.list[0]!.b]
		]
	])('%s', (how, write, pick) => {
		const name = `t.alias.${how}`;
		const s = new SharedState(name, lists());
		const o = { n: 1 };
		write(s.current, o);
		const [a, b] = pick(raw(name) as Lists);
		expect(a).toEqual({ n: 1 });
		expect(a).not.toBe(o);
		expect(a).toBe(b);
	});

	it('Map#getOrInsert(o, o) stores one object as key and value', () => {
		const s = new SharedState('t.alias.getOrInsert', lists());
		const m = s.current.m as Map<unknown, unknown> & {
			getOrInsert?: (k: unknown, v: unknown) => unknown;
		};
		if (typeof m.getOrInsert !== 'function') return;
		const o = { n: 1 };
		m.getOrInsert(o, o);
		const [k, v] = [...(raw('t.alias.getOrInsert') as Lists).m.entries()][0]!;
		expect(k).toBe(v);
	});

	it('two writes of the same object make two copies', () => {
		const s = new SharedState('t.alias.two', lists());
		const o = { n: 1 };
		s.current.list.push(o);
		s.current.list.push(o);
		const now = raw('t.alias.two') as Lists;
		expect(now.list[1]).toEqual(now.list[2]);
		expect(now.list[1]).not.toBe(now.list[2]);
	});

	it('a value of the state written with a new object keeps its place in the store', () => {
		const s = new SharedState('t.alias.mixed', lists());
		const o = { n: 1 };
		s.current.list.push(s.current.list[0]!, o, o);
		const now = raw('t.alias.mixed') as Lists;
		expect(now.list[1]).toBe(now.list[0]);
		expect(now.list[2]).toBe(now.list[3]);
	});
});

interface Kinds {
	d: Date;
	r: RegExp;
	m: Map<string, Box>;
	st: Set<string>;
	u8: Uint8Array;
	buf: ArrayBuffer;
	view: Int16Array;
	dv: DataView;
	num: number;
	url: URL;
	params: URLSearchParams;
	o: Box;
}

function kinds(): Kinds {
	const buf = new ArrayBuffer(4);
	return {
		d: new Date(5),
		r: /a/gi,
		m: new Map([['a', { n: 1 }]]),
		st: new Set(['x']),
		u8: new Uint8Array([1, 2]),
		buf,
		view: new Int16Array(buf, 2, 1),
		dv: new DataView(buf),
		num: Object(3) as number,
		url: new URL('https://example.com/?q=1'),
		params: new URLSearchParams('a=1'),
		o: { x: 1 }
	};
}

describe('a value of the state inside a new value is copied as the value it is', () => {
	it('a whole write of the state spread into a new object keeps every kind', () => {
		const s = new SharedState('t.inside.spread', kinds());
		s.current = { ...s.current, o: { x: 2 } };
		expect(stringify(raw('t.inside.spread'))).toBe(stringify({ ...kinds(), o: { x: 2 } }));
	});

	it.each(Object.keys(kinds()) as (keyof Kinds)[])(
		'%s, nested in an object written to the state, is stored as a copy of it',
		(key) => {
			const name = `t.inside.nested.${key}`;
			const s = new SharedState(name, kinds());
			(s.current.o as Box).copy = { inner: s.current[key] };
			const now = raw(name) as Kinds;
			const inner = (now.o.copy as { inner: unknown }).inner;
			expect(stringify(inner)).toBe(stringify(kinds()[key]));
			expect(inner).not.toBe(now[key]);
		}
	);

	it("a typed array and its buffer written together still share the buffer's bytes", () => {
		const s = new SharedState('t.inside.shared', kinds());
		s.current.o.pair = { buf: s.current.buf, view: s.current.view };
		const pair = (raw('t.inside.shared') as Kinds).o.pair as { buf: ArrayBuffer; view: Int16Array };
		expect(pair.view.buffer).toBe(pair.buf);
	});

	it("another state's value nested in a write is stored as a copy of it", () => {
		const a = new SharedState('t.inside.other.a', { o: {} as Box });
		const b = new SharedState('t.inside.other.b', kinds());
		a.current.o.when = { d: b.current.d, u8: b.current.u8 };
		const when = (raw('t.inside.other.a') as { o: Box }).o.when as { d: Date; u8: Uint8Array };
		expect(when.d.getTime()).toBe(5);
		expect(Array.from(when.u8)).toEqual([1, 2]);
	});
});

describe("a delete of a stored Map's, Set's or Date's own property publishes", () => {
	it.each(['m', 'st', 'd', 'r', 'u8', 'url'] as const)('%s', async (key) => {
		const name = `t.delete.own.${key}`;
		const s = new SharedState(name, kinds());
		(s.current[key] as unknown as Box).extra = 1;
		await Promise.resolve();
		expect(await publishes(name, () => delete (s.current[key] as unknown as Box).extra)).toBe(1);
		expect(Object.hasOwn(raw(name) as Kinds[typeof key], 'extra')).toBe(false);
		expect(await publishes(name, () => delete (s.current[key] as unknown as Box).extra)).toBe(0);
	});
});

describe("a typed array's own kind's methods in shared state", () => {
	interface Bytes {
		u8: Uint8Array & { toHex?(): string; setFromHex?(hex: string): unknown };
		f64: Float64Array;
	}
	const bytes = (): Bytes => ({ u8: new Uint8Array([1, 2, 3]), f64: new Float64Array([1]) });

	it.runIf(typeof (Uint8Array.prototype as { toHex?: unknown }).toHex === 'function')(
		"Uint8Array's own toHex reads and setFromHex writes, once",
		async () => {
			const s = new SharedState('t.bin.own.u8', bytes());
			expect(s.current.u8.toHex!()).toBe('010203');
			expect(await publishes('t.bin.own.u8', () => s.current.u8.setFromHex!('0909'))).toBe(1);
			expect(Array.from((raw('t.bin.own.u8') as Bytes).u8)).toEqual([9, 9, 3]);
		}
	);

	it("a Float64Array answers no method only a Uint8Array has, as a plain one doesn't", () => {
		const s = new SharedState('t.bin.own.f64', bytes());
		expect((s.current.f64 as unknown as { toHex?: unknown }).toHex).toBe(
			(new Float64Array(1) as unknown as { toHex?: unknown }).toHex
		);
	});
});

describe("an array's length in shared state is converted as a plain array converts it", () => {
	it('a value of the state written as a length never reaches a patched Symbol.toPrimitive raw', () => {
		const s = new SharedState('t.length.raw', { list: [1, 2], o: { n: 1 } as Box });
		const seen: unknown[] = [];
		spying(Object.prototype, Symbol.toPrimitive)(seen, () => {
			try {
				Reflect.set(s.current.list, 'length', s.current.o);
				// oxlint-disable-next-line ogygia/no-silent-failures -- Object.prototype has no Symbol.toPrimitive to call through to; what the test checks is what the patch received
			} catch {}
		});
		const stored = raw_objects('t.length.raw');
		expect(seen.filter((v) => stored.has(v as object))).toEqual([]);
	});

	it.each<[string, unknown, number, number]>([
		['-0 over 0 publishes nothing', -0, 0, 0],
		['"1" sets 1 and publishes once', '1', 1, 1],
		['an object with valueOf sets what valueOf gives', { valueOf: () => 1 }, 1, 1]
	])('%s', async (how, length, now, published) => {
		const name = `t.length.convert.${how}`;
		const s = new SharedState(name, { list: [] as number[] });
		const plain: number[] = [];
		Reflect.set(plain, 'length', length);
		expect(await publishes(name, () => Reflect.set(s.current.list, 'length', length))).toBe(
			published
		);
		expect((raw(name) as { list: number[] }).list.length).toBe(now);
		expect(plain.length).toBe(now);
	});
});

describe('Array#fill in shared state checks its value only when it stores it', () => {
	it('fill over an empty range stores nothing, checks nothing and publishes nothing', async () => {
		const s = new SharedState('t.fill.empty', { list: [1, 2] });
		let answer: unknown;
		expect(
			await publishes(
				't.fill.empty',
				() => (answer = s.current.list.fill((() => 1) as never, 1, 1))
			)
		).toBe(0);
		expect(answer).toBe(s.current.list);
		expect(raw('t.fill.empty')).toEqual({ list: [1, 2] });
	});

	it('fill converts its start and end before it reads the value, as the built-in does', () => {
		const order: string[] = [];
		const value = {
			get n() {
				order.push('value');
				return 1;
			}
		};
		const start = { valueOf: () => (order.push('start'), 0) };
		const end = { valueOf: () => (order.push('end'), 1) };
		const s = new SharedState('t.fill.order', { list: [1, 2] as unknown[] });
		s.current.list.fill(value, start as never, end as never);
		expect(order).toEqual(['start', 'end', 'value']);
	});
});

describe('Temporal values in shared state, where the runtime has Temporal', () => {
	const Temporal = (globalThis as { Temporal?: { PlainDate: { from(s: string): object } } })
		.Temporal;

	it.runIf(Temporal !== undefined)('a PlainDate answers its getters and methods', () => {
		const s = new SharedState('t.temporal', { date: Temporal!.PlainDate.from('2020-01-31') });
		const date = s.current.date as { year: number; add(d: object): object; toString(): string };
		expect(date.year).toBe(2020);
		expect(String(date.add({ days: 1 }))).toBe('2020-02-01');
		expect(date.toString()).toBe('2020-01-31');
	});
});

const TEMPORAL = (
	globalThis as unknown as { Temporal?: Record<string, { from(s: string): object }> }
).Temporal;

/** One value of each kind devalue serializes that shared state refuses, by name. */
function refused_kinds(): [string, () => object][] {
	const out: [string, () => object][] = [
		['a URL', () => new URL('https://example.com/a?q=1')],
		['URLSearchParams', () => new URLSearchParams('a=1')],
		['a boxed Number', () => Object(1.5) as object],
		['a boxed String', () => Object('ab') as object],
		['a boxed Boolean', () => Object(false) as object],
		['a boxed BigInt', () => Object(2n) as object]
	];
	if (TEMPORAL) {
		out.push(
			['a Temporal.PlainDate', () => TEMPORAL.PlainDate!.from('2020-01-31')],
			['a Temporal.Instant', () => TEMPORAL.Instant!.from('2020-01-01T00:00:00Z')],
			['a Temporal.Duration', () => TEMPORAL.Duration!.from('PT1H')]
		);
	}
	return out;
}

describe('URL, URLSearchParams, boxed and Temporal values are refused on every write', () => {
	interface Holder {
		o: Box;
		list: unknown[];
		m: Map<string, unknown>;
		st: Set<unknown>;
	}
	const holder = (): Holder => ({ o: { x: 1 }, list: [1], m: new Map(), st: new Set() });
	const vanilla = (name: string) =>
		(
			globalThis as unknown as {
				ogygia: { shared(n: string): { set(v: unknown): void } };
			}
		).ogygia.shared(name);

	const writes: [string, (s: SharedState<Holder>, v: object, name: string) => unknown][] = [
		['written whole', (s, v) => (s.current = { ...holder(), o: v as Box })],
		['nested in a whole write', (s, v) => (s.current = { ...holder(), o: { deep: [{ v }] } })],
		['set on a property', (s, v) => (s.current.o.y = v)],
		['nested in a property write', (s, v) => (s.current.o.y = { inner: [v] })],
		['pushed', (s, v) => s.current.list.push(v)],
		['nested in a push', (s, v) => s.current.list.push({ inner: v })],
		['spliced in', (s, v) => s.current.list.splice(0, 0, v)],
		['filled', (s, v) => s.current.list.fill(v)],
		['set in a Map', (s, v) => s.current.m.set('k', v)],
		['a Map key', (s, v) => s.current.m.set(v as unknown as string, 1)],
		['added to a Set', (s, v) => s.current.st.add(v)],
		['through the vanilla door', (_, v, name) => vanilla(name).set({ o: v })],
		['nested through the vanilla door', (_, v, name) => vanilla(name).set({ o: { a: [v] } })]
	];

	for (const [kind, make] of refused_kinds()) {
		it.each(writes)(
			`${kind} %s throws shared_state_not_plain and leaves the store`,
			async (how, write) => {
				const name = `t.refused.${kind}.${how}`;
				const s = new SharedState(name, holder());
				const before = version(name);
				expect_not_plain(() => write(s, make(), name));
				await Promise.resolve();
				expect(version(name)).toBe(before);
				expect(stringify(raw(name))).toBe(stringify(holder()));
			}
		);

		it(`${kind} in the opening value throws shared_state_not_plain`, () => {
			expect_not_plain(() => new SharedState(`t.refused.${kind}.initial`, { v: make() }));
			expect_not_plain(
				() => new SharedState(`t.refused.${kind}.initial.nested`, { o: { a: [make()] } })
			);
		});
	}

	it('the refusal names the kind and what to store instead', () => {
		const s = new SharedState('t.refused.reason', holder());
		expect(() => (s.current.o.u = new URL('https://example.com/'))).toThrow(
			/Shared state cannot hold a URL; store its href instead/
		);
	});
});

describe('a method or getter an engine adds later runs on a copy, never on the stored value', () => {
	it('a getter or method added before ogygia loads never receives the stored value', async () => {
		const seen: unknown[] = [];
		const getter = {
			configurable: true,
			get(this: unknown) {
				seen.push(this);
				return 1;
			}
		};
		const method = {
			configurable: true,
			writable: true,
			value(this: unknown) {
				seen.push(this);
				return 1;
			}
		};
		const added: [object, PropertyKey, PropertyDescriptor][] = [
			[TYPED_PROTO, 'og_later', getter],
			[ArrayBuffer.prototype, 'og_later', getter],
			[DataView.prototype, 'og_later', getter],
			[RegExp.prototype, 'og_later', getter],
			[Date.prototype, 'getOgLater', method]
		];
		for (const [owner, key, d] of added) Object.defineProperty(owner, key, d);
		try {
			vi.resetModules();
			const { SharedState: Loaded } = await import('../src/shared-state.ts');
			const buf = new ArrayBuffer(4);
			const s = new Loaded('t.later', {
				u8: new Uint8Array([1, 2]),
				buf,
				dv: new DataView(buf),
				r: /a/g,
				d: new Date(0)
			});
			const later = (v: object) => (v as { og_later: unknown }).og_later;
			later(s.current.u8);
			later(s.current.buf);
			later(s.current.dv);
			later(s.current.r);
			(s.current.d as unknown as { getOgLater(): unknown }).getOgLater();
		} finally {
			for (const [owner, key] of added) Reflect.deleteProperty(owner, key);
		}
		expect(seen).toHaveLength(5);
		const stored = raw_objects('t.later');
		expect(seen.filter((v) => stored.has(v as object))).toEqual([]);
	});
});

describe('a subarray of a stored typed array, written back into the state', () => {
	it('shares the stored bytes, as a plain subarray does', () => {
		const make = () => ({ u8: new Uint8Array([1, 2, 3]), list: [] as Uint8Array[] });
		const plain = make();
		const s = new SharedState('t.bin.subarray.alias', make());
		for (const v of [plain, s.current]) {
			v.list.push(v.u8.subarray(1));
			v.u8[1] = 9;
		}
		const now = raw('t.bin.subarray.alias') as ReturnType<typeof make>;
		expect(Array.from(now.list[0]!)).toEqual(Array.from(plain.list[0]!));
		expect(now.list[0]!.buffer).toBe(now.u8.buffer);
		expect(Array.from(s.current.list[0]!)).toEqual([9, 3]);
	});
});
