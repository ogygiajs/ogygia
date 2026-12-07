/**
 * THE BOUNDARY CORPUS — 21 cases from a real production migration target, as executable specs.
 *
 * Each case (C1–C21) models one anonymized pattern found in a large SvelteKit codebase (178
 * setContext sites, 771 store singletons); the traps they keep are in internal/notes/boundary-corpus.md.
 * Built mechanisms are asserted; designed-but-unbuilt ones are `it.todo` — so this file is
 * the live progress checklist of the transportable seam.
 */
import { describe, it, expect } from 'vitest';
import { get, writable, derived } from 'svelte/store';
import { parse, stringify } from 'devalue';
import {
	STORE_WIRE_KEY,
	reduce_store,
	revive_store,
	__register_store_factory,
	mark_store
} from '../src/store-transport.ts';
import { classify_boundary } from '../src/boundary.ts';
import { set_ctx_recorder, record_ctx } from '../src/context-registry.ts';

type StorePayload = Parameters<typeof revive_store>[0];

const enc = (v: unknown) => stringify(v, { [STORE_WIRE_KEY]: reduce_store });
const dec_client = (s: string) =>
	parse(s, { [STORE_WIRE_KEY]: (d: StorePayload) => revive_store(d, true) });
const refusals = (v: unknown, key = '') =>
	classify_boundary(v, key).filter((f) => f.kind === 'refuse');
const warns = (v: unknown, key = '') => classify_boundary(v, key).filter((f) => f.kind === 'warn');

// ─── Group 1 — plain data (crosses free) ────────────────────────────────────────

describe('Group 1: plain data', () => {
	it('C1: flags and strings cross byte-identical', () => {
		const ctx = { dir: 'rtl', disableSchema: true, datePublished: '2026-01-01' };
		expect(dec_client(enc(ctx))).toEqual(ctx);
		expect(refusals(ctx)).toEqual([]);
	});
});

// ─── Group 2 — same-island values (the granularity filter keeps them OFF the wire) ──

describe('Group 2: same-island (the explicit granularity marker: { islands: false })', () => {
	// Inference from getContext call-sites was REJECTED: `import { getContext as x }`, wrapper
	// modules, and custom context layers make any scan under-inclusive — and a missing key inside
	// an island is the fatal direction. The marker is explicit; the default bridges (safe).
	const record = (entries: Array<[string, unknown, { islands?: boolean }?]>) => {
		const bag = new Map<string, unknown>();
		set_ctx_recorder((k, v) => bag.set(k, v));
		for (const [k, v, opts] of entries) record_ctx(k, v, opts);
		set_ctx_recorder(null);
		return bag;
	};

	it('C5: DOM-ref stores + callbacks marked { islands: false } never reach the marker', () => {
		const bag = record([
			['scrollRefs', writable({ el: null }), { islands: false }],
			['dir', 'rtl'] // unmarked → bridges (default)
		]);
		expect(bag.has('scrollRefs')).toBe(false);
		expect(bag.get('dir')).toBe('rtl');
	});
});

// ─── Group 3 — stores spanning islands (auto-wire + reunify) ────────────────────

describe('Group 3: store auto-wire', () => {
	it('C10: a derived store crossing → loud warn (the derivation is lost), value still seeds', () => {
		const base = writable(2);
		const doubled = derived(base, (n) => n * 2);
		expect(warns({ doubled }).some((f) => /derivation/.test(f.detail))).toBe(true);
		// and the seed itself does cross:
		const revived = dec_client(enc({ doubled })) as { doubled: never };
		expect(get(revived.doubled)).toBe(4);
	});
});

// ─── Group 4 — mixed objects ─────────────────────────────────────────────────────

describe('Group 4: mixed objects', () => {
	it.todo('C11b: og.$ hoists onChange (compile-visible closure → tagged module + bound captures)');

	it('C12: the mega-object (store + async network methods + DOM mutation) — every function path named', () => {
		const ctx = {
			buyStore: writable({ selectedId: null }),
			fetchProducts: async () => {},
			changeSelected: () => {}
		};
		const found = refusals(ctx);
		expect(found.map((f) => f.path).sort()).toEqual(['changeSelected', 'fetchProducts']);
	});
	it.todo(
		'C12b: network methods migrate to remote functions; the DOM-mutating one stays same-island'
	);
});

// ─── Group 5 — genuinely can't cross (locate + refuse) ──────────────────────────

describe('Group 5: refusals', () => {
	it('C16: a secret-looking key → policy refusal (serializes fine, must not ship)', () => {
		expect(refusals('eyJhbGciOi...', 'emailToken')[0]?.detail).toMatch(/secret/);
		expect(refusals('sk_live_abc', 'apiKey')[0]?.detail).toMatch(/secret/);
	});

	it('C17: a side-effecting factory runs ONCE per handle on the client (reunify = no double listeners)', () => {
		let creations = 0;
		function createSized(seed: { width: number }) {
			creations++;
			const { subscribe, set } = writable(seed);
			return mark_store({ subscribe, set }, 'corpus/sized#createSized');
		}
		__register_store_factory('corpus/sized#createSized', createSized);
		const payload = enc(createSized({ width: 0 }));
		creations = 0; // ignore the server-side creation
		dec_client(payload);
		dec_client(payload); // second island, same handle
		expect(creations).toBe(1); // memoized by wire id — listeners can't double-register
	});
});

// ─── Group 6 — hazards islands expose ────────────────────────────────────────────

describe('Group 6: exposure hazards', () => {
	it('C20: same KEY, different store instances (layout vs page) stay distinct; same instance reunites', () => {
		const layout_user = writable({ id: 'u1' });
		const page_user = writable({ id: 'u1' }); // equal VALUE, different identity
		const out = dec_client(enc({ a: layout_user, b: page_user })) as { a: object; b: object };
		expect(out.a).not.toBe(out.b); // identity-keyed, not key/path-keyed
		const same = dec_client(enc({ a: layout_user, b: layout_user })) as { a: object; b: object };
		expect(same.a).toBe(same.b);
	});

	it.todo('C21: a dev warning when a context payload exceeds a size threshold');
});
