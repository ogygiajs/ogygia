/**
 * The transportable-seam conformance suite.
 *
 * Cases are drawn from a census of a real large SvelteKit app (178 setContext sites, 771
 * store singletons) — each test models one pattern found there, so this suite IS the
 * migration contract: what auto-wires, what warns, what refuses (and how precisely).
 */
import { describe, it, expect } from 'vitest';
import { get, writable, derived, readonly } from 'svelte/store';
import { parse, stringify } from 'devalue';
import {
	STORE_WIRE_KEY,
	reduce_store,
	revive_store,
	__register_store_factory,
	mark_store,
	store_tag,
	is_store
} from '../src/store-transport.ts';
import { classify_boundary, boundary_problems, configure_boundary } from '../src/boundary.ts';
import { serialize_provided_context, serialize_context } from '../src/context-bridge.ts';
import { REF_WIRE_KEY, ref_reviver } from '../src/ref.ts';

/** The seams now emit ONE hub key — parse their output the way an island does. */
const parse_seam = (text: string) =>
	parse(text, { [REF_WIRE_KEY]: ref_reviver(true) }) as Record<string, unknown>;

/** Round-trip helpers: server encode → client decode (remember) / server decode (fresh). */
const enc = (v: unknown) => stringify(v, { [STORE_WIRE_KEY]: reduce_store });
type StorePayload = Parameters<typeof revive_store>[0];
const dec_client = (s: string) =>
	parse(s, { [STORE_WIRE_KEY]: (d: StorePayload) => revive_store(d, true) });
const dec_server = (s: string) =>
	parse(s, { [STORE_WIRE_KEY]: (d: StorePayload) => revive_store(d, false) });

/** The registries live on globalThis — flush the live map between tests via fresh ids
 *  (each test creates fresh stores, so ids never collide; nothing to reset). */

// ─── Group 1: plain data crosses free (census C1–C4) ────────────────────────────

describe('plain data', () => {
	it('strings / booleans / objects / arrays cross byte-identical', () => {
		const value = { dir: 'rtl', disableFaq: true, blocks: [{ id: 'b1', opts: { n: 1 } }] };
		expect(dec_client(enc(value))).toEqual(value);
	});

	it('Map and Set cross via devalue natively (census C18)', () => {
		const value = { colors: new Map([['red', '#f00']]), tags: new Set(['a']) };
		const out = dec_client(enc(value)) as typeof value;
		expect(out.colors.get('red')).toBe('#f00');
		expect(out.tags.has('a')).toBe(true);
	});
});

// ─── Group 3: stores auto-wire + reunify (census C8, C9, C13) ───────────────────

describe('store auto-wire', () => {
	it('a bare writable crosses: value survives, client store is live', () => {
		const server_store = writable({ count: 1 });
		const revived = dec_client(enc(server_store)) as ReturnType<typeof writable>;
		expect(is_store(revived)).toBe(true);
		expect(get(revived)).toEqual({ count: 1 });
		revived.set({ count: 2 });
		expect(get(revived)).toEqual({ count: 2 });
	});

	it('REUNIFICATION: two islands decoding the same handle share ONE live store (C8)', () => {
		const server_store = writable('dark');
		const payload = enc({ theme: server_store });
		const island_a = (dec_client(payload) as { theme: ReturnType<typeof writable> }).theme;
		const island_b = (dec_client(payload) as { theme: ReturnType<typeof writable> }).theme;
		expect(island_a).toBe(island_b); // same instance, not equal copies
		island_a.set('light');
		expect(get(island_b)).toBe('light'); // A's set repaints B
	});

	it('SERVER ISOLATION: remember:false decodes fresh per request', () => {
		const s = writable(0);
		const payload = enc(s);
		const req1 = dec_server(payload);
		const req2 = dec_server(payload);
		expect(req1).not.toBe(req2); // per-request isolation, like wire classes
	});

	it('registered factory rebuilds custom methods (createWritableStore pattern, C9)', () => {
		// the target repo's house factory: methods over a closure
		function createCounter(seed = 0) {
			const { subscribe, set, update } = writable(seed);
			return mark_store(
				{ subscribe, set, update, increment: () => update((n) => n + 1) },
				'test/counter#createCounter'
			);
		}
		__register_store_factory('test/counter#createCounter', createCounter);

		const server_store = createCounter(5);
		const revived = dec_client(enc(server_store)) as ReturnType<typeof createCounter>;
		expect(get(revived)).toBe(5); // seed crossed
		revived.increment(); // method REBUILT from the factory, not serialized
		expect(get(revived)).toBe(6);
	});

	it('a frozen store marked with its factory crosses with its tag, so its methods are rebuilt', () => {
		const made = (seed = 0) => {
			const { subscribe, set, update } = writable(seed);
			return { subscribe, set, update, reset: () => set(0) };
		};
		__register_store_factory('test/frozen#made', made);
		const warns: unknown[] = [];
		const orig = console.warn;
		console.warn = (m: unknown) => void warns.push(m);
		try {
			const frozen = mark_store(Object.freeze(made(4)), 'test/frozen#made');
			const revived = dec_client(enc(frozen)) as ReturnType<typeof made>;
			expect(get(revived)).toBe(4);
			revived.reset();
			expect(get(revived)).toBe(0);
		} finally {
			console.warn = orig;
		}
		expect(warns).toEqual([]);
	});

	it('a registry an older copy of ogygia made, with no tags, still takes a mark', () => {
		const KEY = Symbol.for('ogygia.stores');
		const g = globalThis as Record<symbol, unknown>;
		const before = g[KEY];
		const made = (seed = 0) => {
			const { subscribe, set, update } = writable(seed);
			return { subscribe, set, update, reset: () => set(0) };
		};
		try {
			g[KEY] = { factories: new Map() };
			__register_store_factory('test/old-registry#made', made);
			const store = mark_store(made(2), 'test/old-registry#made');
			const revived = dec_client(enc(store)) as ReturnType<typeof made>;
			revived.reset();
			expect(get(revived)).toBe(0);
		} finally {
			g[KEY] = before;
		}
	});

	it('a mark crosses between copies of ogygia: it is still written on the store, and one written there is read', () => {
		const TAG = Symbol.for('ogygia.store.tag');
		const marked = mark_store(writable(1), 'test/copies#a');
		expect((marked as unknown as Record<symbol, unknown>)[TAG]).toBe('test/copies#a');
		const made = (seed = 0) => {
			const { subscribe, set, update } = writable(seed);
			return { subscribe, set, update, reset: () => set(0) };
		};
		__register_store_factory('test/copies#b', made);
		const older = Object.defineProperty(made(3), TAG, { value: 'test/copies#b' });
		const revived = dec_client(enc(older)) as ReturnType<typeof made>;
		expect(get(revived)).toBe(3);
		revived.reset();
		expect(get(revived)).toBe(0);
	});

	it('a store marked twice keeps its first mark, in this copy of ogygia and in an older one', () => {
		const TAG = Symbol.for('ogygia.store.tag');
		const twice = mark_store(mark_store(writable(1), 'test/twice#first'), 'test/twice#second');
		expect(store_tag(twice)).toBe('test/twice#first');
		expect((twice as unknown as Record<symbol, unknown>)[TAG]).toBe('test/twice#first');
		const frozen = Object.freeze(writable(1));
		mark_store(mark_store(frozen, 'test/twice#first'), 'test/twice#second');
		expect(store_tag(frozen)).toBe('test/twice#first');
		const older = Object.defineProperty(writable(1), TAG, { value: 'test/twice#older' });
		expect(store_tag(mark_store(older, 'test/twice#newer'))).toBe('test/twice#older');
	});

	it('the boundary check names every method a store would lose, its class methods too, and says it is refused', () => {
		class Counter {
			subscribe(run: (v: number) => void) {
				run(0);
				return () => {};
			}
			bump() {}
		}
		const found = boundary_problems({ c: new Counter() });
		expect(found.map((f) => f.detail).join(' ')).toMatch(/bump[\s\S]*refused/);
		expect(found.map((f) => f.detail).join(' ')).not.toMatch(/mark_store|plain writable/);
	});

	it('unregistered factory tag DEGRADES to a plain writable (graceful floor) with a warning', () => {
		const s = mark_store(writable(1), 'test/ghost#neverRegistered');
		const warns: string[] = [];
		const orig = console.warn;
		console.warn = (m: string) => void warns.push(String(m));
		try {
			const revived = dec_client(enc(s));
			expect(is_store(revived)).toBe(true); // value crossed, set/subscribe work
			expect(get(revived as never)).toBe(1);
			expect(warns.some((w) => /factory not loaded/.test(w))).toBe(true);
		} finally {
			console.warn = orig;
		}
	});

	it('an unregistered custom store with a method of its own is refused, naming the method (#2385)', () => {
		const { subscribe, set, update } = writable([1]);
		const custom = { subscribe, set, update, reset: () => set([]) };
		expect(() => enc(custom)).toThrow(/method `reset`[\s\S]*can't cross/);
	});

	it('an unregistered store with only subscribe, set and update crosses as a plain writable', () => {
		const { subscribe, set, update } = writable([1]);
		const revived = dec_client(enc({ subscribe, set, update })) as Record<string, unknown>;
		expect(get(revived as never)).toEqual([1]);
	});
});

// ─── The classifier: warn/refuse with paths (census C10, C14–C16, D) ───────────

describe('boundary classifier', () => {
	it('derived store → warn (seeding loses the derivation, C10)', () => {
		const base = writable(2);
		const doubled = derived(base, (n) => n * 2);
		const findings = classify_boundary({ doubled });
		expect(
			findings.some((f) => f.kind === 'warn' && f.path === 'doubled' && /derivation/.test(f.detail))
		).toBe(true);
	});

	it('readonly() wrapper → warn like derived (builder-tc getter pattern, C8 consumer)', () => {
		const findings = classify_boundary(readonly(writable(1)));
		expect(findings.some((f) => f.kind === 'warn' && /derived|frozen/i.test(f.detail))).toBe(true);
	});

	it('store with custom methods but no factory → warn NAMING the methods (C9/C13)', () => {
		const { subscribe, set, update } = writable(0);
		const findings = classify_boundary({
			counter: { subscribe, set, update, increment() {}, reset() {} }
		});
		const warn = findings.find((f) => f.kind === 'warn' && f.path === 'counter');
		expect(warn?.detail).toMatch(/increment/);
		expect(warn?.detail).toMatch(/reset/);
	});

	it('bare function → refuse with the fix options (census D: trackPageView)', () => {
		const findings = classify_boundary({ trackPageView: () => {} });
		const refusal = findings.find((f) => f.kind === 'refuse');
		expect(refusal?.path).toBe('trackPageView');
		expect(refusal?.detail).toMatch(/remote function|og\.wire|island/);
	});

	it('live DOM node → refuse with path (census C14: menubar/carousel refs)', () => {
		const fake_el = { nodeType: 1, nodeName: 'DIV' }; // DOM shape without a browser
		const findings = classify_boundary({ ui: { root: fake_el } });
		const refusal = findings.find((f) => f.kind === 'refuse');
		expect(refusal?.path).toBe('ui.root');
		expect(refusal?.detail).toMatch(/DOM node/);
	});

	it('cyclic PLAIN object is fine (devalue-native); cyclic CLASS instance refuses (C15)', () => {
		// plain-object cycle: devalue serializes it natively — no refusal, and it round-trips
		const node: Record<string, unknown> = { id: 'step1' };
		node.self = node;
		expect(classify_boundary({ stepper: node }).some((f) => f.kind === 'refuse')).toBe(false);
		const out = dec_client(enc({ stepper: node })) as { stepper: Record<string, unknown> };
		expect(out.stepper.self).toBe(out.stepper);

		// class-instance cycle (linked list with next/prev): the class check refuses it
		class StepNode {
			next: StepNode | null = null;
		}
		const a = new StepNode();
		a.next = a;
		const findings = classify_boundary({ stepper: a });
		expect(findings.some((f) => f.kind === 'refuse' && /StepNode/.test(f.detail))).toBe(true);
	});

	it('unwired class instance → refuse naming the class', () => {
		class LinkedList {
			head = null;
		}
		const findings = classify_boundary({ list: new LinkedList() });
		const refusal = findings.find((f) => f.kind === 'refuse');
		expect(refusal?.path).toBe('list');
		expect(refusal?.detail).toMatch(/LinkedList/);
		expect(refusal?.detail).toMatch(/og\.wire/);
	});

	it('clean values produce no problems', () => {
		expect(boundary_problems({ dir: 'rtl', n: 1, store: writable(0) })).toEqual([]);
	});
});

// ─── Boundary traps (census C4/C10/C16/C17/C19) ───────────────────────────────

describe('boundary traps', () => {
	it('reunify ids are identity-based: one object under two keys stays one instance (C4/C20)', () => {
		const block = { id: 'blk-1', options: { n: 1 } };
		const out = dec_client(enc({ a: block, b: { nested: block } })) as {
			a: object;
			b: { nested: object };
		};
		expect(out.a).toBe(out.b.nested);

		const shared = writable('dark');
		const stores = dec_client(enc({ a: shared, b: { nested: shared } })) as {
			a: { subscribe: typeof shared.subscribe };
			b: { nested: { subscribe: typeof shared.subscribe } };
		};
		expect(stores.a).toBe(stores.b.nested);
	});

	it('secrets ride plain values: only policy catches them (C16)', () => {
		const secret = 'eyJhbGciOi...';
		expect(dec_client(enc({ emailToken: secret }))).toEqual({ emailToken: secret });
		expect(
			classify_boundary(secret, 'emailToken').some(
				(f) => f.kind === 'refuse' && /secret/.test(f.detail)
			)
		).toBe(true);
		try {
			configure_boundary({ allow: ['emailToken'] });
			expect(classify_boundary(secret, 'emailToken').some((f) => f.kind === 'refuse')).toBe(false);
		} finally {
			configure_boundary({});
		}
	});

	it('decode may run in the browser: a factory side-effect does not re-fire per island (C17)', () => {
		let creations = 0;
		const tag = 'seam/trap-side-effect#factory';
		function create(seed: { width: number }) {
			creations++;
			const { subscribe, set } = writable(seed);
			return mark_store({ subscribe, set }, tag);
		}
		__register_store_factory(tag, create);
		const payload = enc(create({ width: 0 }));
		creations = 0;
		dec_client(payload);
		dec_client(payload);
		expect(creations).toBe(1);
	});

	it('derived has no seed: seeding it always warns (C10)', () => {
		const base = writable(2);
		const doubled = derived(base, (n) => n * 2);
		const findings = classify_boundary({ doubled });
		expect(
			findings.some((f) => f.kind === 'warn' && f.path === 'doubled' && /derivation/.test(f.detail))
		).toBe(true);
		const revived = dec_client(enc({ doubled })) as { doubled: never };
		expect(get(revived.doubled)).toBe(4);
	});

	it('module singletons are a cross-request hazard, surfaced not hidden: each server decode is its own (C19)', () => {
		const shared = writable(0);
		const payload = enc({ shared });
		const first = dec_server(payload) as { shared: ReturnType<typeof writable> };
		const second = dec_server(payload) as { shared: ReturnType<typeof writable> };
		expect(first.shared).not.toBe(second.shared);
		first.shared.set(1);
		expect(get(second.shared)).toBe(0);
		expect(get(shared)).toBe(0);
	});
});

// ─── The context bridge path end-to-end (the drop-in setContext marker) ────────

describe('serialize_provided_context (the page marker)', () => {
	it('bridges plain data and stores; drops functions; keeps the rest (mixed bag)', () => {
		const map = new Map<string, unknown>([
			['currentDir', 'rtl'], // census C1
			['theme', writable('dark')], // census C8
			['trackPageView', () => {}] // census D — must drop, not crash
		]);
		const text = serialize_provided_context(map);
		expect(text).not.toBeNull();
		const out = parse_seam(text!);
		expect(out.currentDir).toBe('rtl');
		expect(is_store(out.theme)).toBe(true);
		expect(get(out.theme as never)).toBe('dark');
		expect('trackPageView' in out).toBe(false); // dropped, page still bridges
	});

	it('serialize_context (Provide path) carries stores too', () => {
		const text = serialize_context({ count: writable(3) });
		const out = parse_seam(text) as { count: never };
		expect(get(out.count)).toBe(3);
	});
});
