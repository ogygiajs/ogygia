// The SharedState MEMBRANE: only inert, devalue-representable data enters the page store —
// two builds' svelte runtimes must never see each other's live values. Reactive proxies
// degrade to snapshots; functions/class instances throw AT THE WRITE SITE.
import { types } from 'node:util';
import { describe, it, expect } from 'vitest';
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
