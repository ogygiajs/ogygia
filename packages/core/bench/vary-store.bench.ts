// The vary store (server/vary-store.ts), as the page store, the region render cache and the
// peer-doc cache use it per request: a lookup walks a resource's tree of varies (recomputing each
// through its owner), then hits, joins the render in flight, or opens one; the opener's ticket
// settles the render and the commit writes the nodes and the leaf through a guard; an evict fences
// the renders in progress and marks a shared backend. Over the in-memory backend (one process's)
// and over one that reads like a remote store (shared by processes, no answer in the same step,
// evict marks beside the entries).
//
// A catalogue: 60 pages, each keyed on a segment (three values) an owner recomputes from a header.
import { bench } from '@bench/heisenbench/bench';
import { scope, STALE, type Scope } from '@ogygia/machine';
import type {
	Got,
	Resource,
	Ticket,
	VaryBackend,
	VaryEntry,
	VaryOwner,
	VaryReads
} from '../src/plugin/vary.ts';
import { region_cache } from '../src/server/render-cache.ts';
import { memory_backend } from '../src/server/vary-memory.ts';
import {
	ticket_answer,
	ticket_headers_left,
	ticket_stored,
	vary_stores,
	type CoreVaryStore
} from '../src/server/vary-store.ts';

const HOST = 'shop.example.com';
const SEGMENTS = ['control', 'wide', 'tall'];
const TTL = 600_000;

/** The owner of `seg`: its value is the `x-seg` header; none without it (the walk ends there). */
const SEG: VaryOwner = {
	prefix: 'seg',
	recompute: (request) => request.headers.get('x-seg') ?? undefined,
	changesAt: () => Date.now() + 3_600_000
};

const page = (i: number): Resource => ({ kind: 'page', id: `/products/${i}`, host: HOST });
const visit = (seg?: string): Request =>
	new Request(`https://${HOST}/p`, seg === undefined ? {} : { headers: { 'x-seg': seg } });
const reads_of = (seg: string): VaryReads => ({
	perVisitor: null,
	varies: new Map([['seg', seg]])
});

/** A backend that reads like a remote store: shared by processes, its answers a step later, no
 *  `getNow`. */
function remote_backend(): VaryBackend<string> {
	const inner = memory_backend<string>();
	return {
		caps: { ...inner.caps, shared: true, keyWritesPerSec: 1000 },
		get: (key) => inner.get(key),
		put: (key, entry, o) => inner.put(key, entry, o),
		evict: (sel) => inner.evict(sel),
		keys: (id) => inner.keys!(id),
		size: () => inner.size!(),
		meta: inner.meta
	};
}

function stores_of(backend: VaryBackend<string>, now?: () => number) {
	const stores = vary_stores({
		owner: (name) => (name === 'seg' ? SEG : undefined),
		build: () => 'b1',
		now,
		wait_until: () => (work) => void work.then(noop, noop)
	});
	const store = stores.open<string>({
		name: 'postrender',
		backend,
		ttl: () => TTL,
		evicted: async () => {}
	});
	return { stores, store };
}

function noop(): void {}

function ticket_of(got: Got<string> | typeof STALE): Ticket<string> | null {
	if (got === STALE || 'hit' in got) return null;
	return 'open' in got ? got.open : got.alone;
}

/** Every page visited once per segment (opened and stored), a joiner on each first visit, then
 *  every page visited again (a hit). */
async function visits(store: CoreVaryStore<string>, pages: number, owner: Scope): Promise<number> {
	const signal = new AbortController().signal;
	let hits = 0;
	for (let p = 0; p < pages; p++)
		for (const seg of SEGMENTS) {
			const opener = await store.get_in(page(p), visit(seg), signal, owner);
			const joiner = store.get_in(page(p), visit(seg), signal, owner);
			const t = ticket_of(opener);
			if (t !== null) await t.settle(`<main>${p} ${seg}</main>`, reads_of(seg), [`p${p}`]);
			const joined = await joiner;
			if (joined !== STALE && 'hit' in joined) hits++;
		}
	for (let p = 0; p < pages; p++)
		for (const seg of SEGMENTS) {
			const got = await store.get_in(page(p), visit(seg), signal, owner);
			if (got !== STALE && 'hit' in got) hits++;
		}
	return hits;
}

bench(
	'vary store, in memory: 60 pages x 3 segments missed, rendered, stored, joined, then hit',
	async ({ store }) => {
		const owner = scope();
		try {
			return await visits(store, 60, owner);
		} finally {
			owner.close();
		}
	},
	{ setup: () => stores_of(memory_backend<string>()) }
);

bench(
	'vary store, a shared remote backend: 60 pages x 3 segments missed, rendered, stored (fence marks read), then hit',
	async ({ store }) => {
		const owner = scope();
		try {
			return await visits(store, 60, owner);
		} finally {
			owner.close();
		}
	},
	{ setup: () => stores_of(remote_backend()) }
);

bench(
	'vary store, a shared remote backend: walks and reads of stored pages, then evicts by resource, tag, vary and prefix',
	async ({ stores, store, fill }) => {
		const owner = scope();
		try {
			await visits(store, fill, owner);
			let n = 0;
			for (let p = 0; p < fill; p++) {
				const walked = await store.walk(page(p), visit(SEGMENTS[p % 3]));
				n += walked?.names.length ?? 0;
				n += walked?.get('seg')?.length ?? 0;
				n += (await store.read(page(p), [['seg', SEGMENTS[p % 3]!]]))?.kind === 'leaf' ? 1 : 0;
				n += store.running(page(p), []) + (store.flying(page(p), []) ? 1 : 0);
			}
			n += (await store.walk(page(fill + 1), visit('wide'))) === null ? 1 : 0;
			n += stores.named('postrender') === store ? 1 : 0;
			for (let p = 0; p < fill; p += 4) n += (await store.evict({ resource: page(p) })).length;
			n += (await stores.evict({ tags: ['p1', 'p5'] })).length;
			n += (await stores.evict({ varies: ['seg'] })).length;
			n += (await store.evict({ prefix: '/products/' })).length;
			return n + store.evicts_running();
		} finally {
			owner.close();
		}
	},
	{ setup: () => ({ ...stores_of(remote_backend()), fill: 24 }) }
);

bench(
	'vary store: renders an evict overtook (moved, evicted again) and renders that outlived their ttl',
	async ({ store, clock }) => {
		const owner = scope();
		const warn = console.warn;
		console.warn = () => {};
		try {
			const signal = new AbortController().signal;
			let n = 0;
			for (let p = 0; p < 12; p++) {
				const t = ticket_of(await store.get_in(page(p), visit('wide'), signal, owner));
				if (t === null) continue;
				await store.evict({ resource: page(p) });
				await t.settle('<main>late</main>', reads_of('wide'), []);
				n += ticket_stored(t) ? 0 : 1;
			}
			for (let p = 12; p < 18; p++) {
				const t = ticket_of(await store.get_in(page(p), visit('tall'), signal, owner));
				if (t === null) continue;
				clock.at += TTL * 2; // the render took longer than the store keeps it
				await t.settle('<main>slow</main>', reads_of('tall'), []);
				n += ticket_stored(t) ? 0 : 1;
			}
			return n + store.moved;
		} finally {
			console.warn = warn;
			owner.close();
		}
	},
	{
		setup: () => {
			const clock = { at: Date.now() };
			return { ...stores_of(remote_backend(), () => clock.at), clock };
		}
	}
);

bench(
	'vary store: final misses past the per-key cap wait for a render to end; a streamed opener lets its joiners go',
	async ({ store }) => {
		const owner = scope();
		try {
			let n = 0;
			// a page keyed on `seg`, visited by requests that carry none: each a final miss
			const first = ticket_of(
				await store.get_in(page(0), visit('wide'), new AbortController().signal, owner)
			);
			await first?.settle('<main>wide</main>', reads_of('wide'), []);
			const tickets: Ticket<string>[] = [];
			const left = new AbortController();
			const calls = Array.from({ length: 7 }, (_, i) =>
				store.get_in(page(0), visit(), i === 6 ? left.signal : new AbortController().signal, owner)
			);
			for (const call of calls.slice(0, 4)) {
				const t = ticket_of(await call);
				if (t !== null) tickets.push(t);
			}
			left.abort(); // one waiting at the cap leaves
			for (const t of tickets) await t.settle(null, { perVisitor: null }, []);
			for (const call of calls.slice(4)) {
				const t = ticket_of(await call);
				n += t === null ? 1 : 0;
				await t?.settle(null, { perVisitor: null }, []);
			}
			// a streamed opener: its headers leave before its body ends, and its joiner renders alone
			const signal = new AbortController().signal;
			for (let p = 1; p < 9; p++) {
				const opener = ticket_of(await store.get_in(page(p), visit('tall'), signal, owner));
				const joiner = store.get_in(page(p), visit('tall'), signal, owner);
				if (opener !== null) ticket_headers_left(opener);
				const alone = ticket_of(await joiner);
				await opener?.settle('<main>tall</main>', reads_of('tall'), []);
				await alone?.settle('<main>tall</main>', reads_of('tall'), []);
				n += alone === null ? 0 : 1;
			}
			return n;
		} finally {
			owner.close();
		}
	},
	{ setup: () => stores_of(memory_backend<string>()) }
);

bench(
	'vary store: shared renders (the region render cache) of 40 regions, each asked three times at once; final misses render alone, one left mid-render',
	async ({ store }) => {
		const signal = new AbortController().signal;
		const owner = scope();
		let n = 0;
		const render =
			(html: string) =>
			(t: Ticket<string>): void => {
				if (ticket_answer(t, { value: html })) void t.settle(html, { perVisitor: null }, []);
			};
		for (let r = 0; r < 40; r++) {
			const resource: Resource = { kind: 'region', id: `r${r}`, host: '' };
			const all = await Promise.all(
				[0, 1, 2].map(() => store.share(resource, visit(), signal, render(`<div>${r}</div>`)))
			);
			for (const got of all) if (got !== STALE && 'shared' in got) n++;
		}
		// a page keyed on `seg`, shared by requests that carry none: each renders alone
		const first = ticket_of(await store.get_in(page(0), visit('wide'), signal, owner));
		await first?.settle('<main>wide</main>', reads_of('wide'), []);
		// a visitor who leaves while the render runs
		const left = new AbortController();
		const leaving = store.share(page(0), visit(), left.signal, () => left.abort());
		n += (await leaving) === STALE ? 1 : 0;
		for (let i = 0; i < 8; i++) {
			const got = await store.share(page(0), visit(), signal, render('<main>alone</main>'));
			if (got !== STALE && 'shared' in got) n++;
		}
		owner.close();
		return n;
	},
	{ setup: () => stores_of(memory_backend<string>()) }
);

/** A shared backend whose puts wait to be let go, some refused (a known fault) or lost (unknown),
 *  and whose evict marks are refused once each. */
function failing_backend() {
	const inner = memory_backend<string>();
	const held: (() => void)[] = [];
	let hold = false;
	const refused = new Set<string>();
	const backend: VaryBackend<string> = {
		caps: { ...inner.caps, shared: true, keyWritesPerSec: 20 },
		get: (key) => inner.get(key),
		put: (key, entry, o) => {
			if (o.id.endsWith('/refused'))
				return Promise.reject(Object.assign(new Error('throttled'), { written: false }));
			if (o.id.endsWith('/lost')) return Promise.reject(new Error('connection reset'));
			if (!hold) return inner.put(key, entry, o);
			return new Promise((resolve, reject) =>
				held.push(() => void inner.put(key, entry, o).then(resolve, reject))
			);
		},
		evict: (sel) => inner.evict(sel),
		meta: {
			get: (key) => inner.meta.get(key),
			put: async (key, value, o) => {
				if (!refused.has(key)) {
					refused.add(key);
					return false;
				}
				return inner.meta.put(key, value, o);
			},
			delete: (key, v) => inner.meta.delete(key, v)
		}
	};
	return {
		backend,
		hold: (on: boolean) => {
			hold = on;
		},
		release: () => {
			for (const go of held.splice(0)) go();
		}
	};
}

const turns = async (n: number): Promise<void> => {
	for (let i = 0; i < n; i++) await Promise.resolve();
};

bench(
	'vary store: a shared backend that fails (puts refused or lost, evict marks refused once), and commits an evict overtook mid-write',
	async ({ store, failing }) => {
		const owner = scope();
		const warn = console.warn;
		console.warn = () => {};
		try {
			const signal = new AbortController().signal;
			let n = 0;
			for (const id of ['/products/refused', '/products/lost']) {
				const resource: Resource = { kind: 'page', id, host: HOST };
				const t = ticket_of(await store.get(resource, visit('wide'), signal));
				await t?.settle('<main>x</main>', reads_of('wide'), []);
				n += t !== null && ticket_stored(t) ? 0 : 1;
			}
			// a render whose entry never came (its etag failed)
			const failed = ticket_of(await store.get_in(page(40), visit('wide'), signal, owner));
			await failed?.settle(Promise.reject(new Error('etag failed')), reads_of('wide'), []);
			// commits whose puts were out when an evict of their page began
			failing.hold(true);
			for (let p = 0; p < 4; p++) {
				const t = ticket_of(await store.get_in(page(p), visit('tall'), signal, owner));
				if (t === null) continue;
				const kept = t.settle('<main>tall</main>', reads_of('tall'), []);
				await turns(40);
				const evicted = store.evict({ resource: page(p) }).catch(() => []);
				await turns(40);
				failing.release();
				await kept;
				n += (await evicted).length;
			}
			failing.hold(false);
			return n + store.moved;
		} finally {
			console.warn = warn;
			owner.close();
		}
	},
	{
		setup: () => {
			const failing = failing_backend();
			return { ...stores_of(failing.backend), failing };
		}
	}
);

bench(
	'vary stores: opened, used once, and closed with their scope',
	async () => {
		const { stores, store } = stores_of(memory_backend<string>());
		const t = ticket_of(
			await store.get_in(page(1), visit('wide'), new AbortController().signal, stores.scope)
		);
		await t?.settle('<main>wide</main>', reads_of('wide'), []);
		const ended =
			t instanceof Object && 'ended' in t ? (t as { ended: Promise<void> }).ended : null;
		await ended;
		stores.scope.close();
		return stores.named('postrender') === undefined ? 1 : 0;
	},
	{ setup: () => ({}) }
);

bench(
	'region render cache: made over the app stores, then 200 reads of kept and missing regions',
	({ stores, keys }) => {
		const cache = region_cache(stores);
		let n = 0;
		for (const key of keys) n += cache.get(key)?.length ?? 0;
		return n;
	},
	{
		setup: () => ({
			stores: stores_of(memory_backend<string>()).stores,
			keys: Array.from({ length: 200 }, (_, i) => ({
				id: `region-${i % 20}`,
				payload: `{"n":${i}}`,
				session: '',
				page: null,
				facts: null,
				nested: false
			}))
		})
	}
);

bench(
	'vary memory backend: 300 puts and gets, an id’s keys, its size, meta records, one put past its max',
	async ({ entries }) => {
		const backend = memory_backend<string>({ max: 250 });
		let n = 0;
		for (const [key, entry, id] of entries)
			n += (await backend.put(key, entry, { ttl: TTL, id, tags: [id] })) ? 1 : 0;
		for (const [key] of entries) {
			n += (await backend.get(key)) === null ? 0 : 1;
			n += backend.peek(key) === null ? 0 : 1;
		}
		for await (const key of backend.keys!('/p/3')) n += key.length;
		n += (await backend.size!()).entries;
		n += (await backend.meta.put('og.ev.x', 'r.1', { ttl: 60 })) ? 1 : 0;
		n += (await backend.meta.put('og.ev.x', 'r.2', { ttl: 60, ifAbsent: true })) ? 1 : 0;
		n += (await backend.meta.get('og.ev.x'))?.length ?? 0;
		n += (await backend.meta.delete('og.ev.x', 'r.9')) ? 1 : 0;
		n += (await backend.meta.delete('og.ev.x', 'r.1')) ? 1 : 0;
		backend.clear();
		// an entry heavier than the whole backend is refused, never kept
		const tiny = memory_backend<string>({ max: 1, weigh: () => 2 });
		const [key, entry, id] = entries[0]!;
		try {
			await tiny.put(key, entry, { ttl: TTL, id, tags: [] });
		} catch {
			n--;
		}
		return n;
	},
	{
		setup: () => {
			const now = Date.now();
			return {
				entries: Array.from({ length: 300 }, (_, i): [string, VaryEntry<string>, string] => [
					`page\0${HOST}\0/p/${i % 30}\0seg=${i}`,
					{
						kind: 'leaf',
						varies: [['seg', String(i)]],
						value: `<main>${i}</main>`,
						build: 'b1',
						host: HOST,
						read: now,
						written: now,
						expires: now + TTL
					},
					`/p/${i % 30}`
				])
			};
		}
	}
);
