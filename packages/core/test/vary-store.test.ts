import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { scope, STALE, type Scope } from '@ogygia/machine';
import { vary_key, vary_tag } from '../src/server/vary-key.ts';
import { memory_backend } from '../src/server/vary-memory.ts';
import { vary_mark } from '../src/policies.ts';
import {
	COMMIT_TIMEOUT_MS,
	evict_deadline,
	STREAM_RENDERS_PER_KEY,
	VARY_DOUBTS_MAX,
	VARY_MOVED_STREAK,
	ticket_headers_left,
	ticket_stored,
	vary_stores,
	type CoreVaryStore,
	type StoresOptions
} from '../src/server/vary-store.ts';
import type {
	EvictSel,
	Got,
	MetaStore,
	PutOptions,
	Resource,
	Ticket,
	VaryBackend,
	VaryEntry,
	VaryReads
} from '../src/plugin/vary.ts';

const RES: Resource = { kind: 'page', id: '/p', host: 'h' };
const TTL = 60_000;

const flush = async (): Promise<void> => {
	for (let i = 0; i < 12; i++) await new Promise<void>((r) => setImmediate(r));
};

/** A visit: its value of `f` (none: the owner cannot recompute it). */
const visit = (f?: string): Request =>
	new Request('http://h/p', f === undefined ? {} : { headers: { 'x-f': f } });

/** What a render read: `f` with its value, or no keyed vary. */
const reads = (f?: string): VaryReads => ({
	perVisitor: null,
	varies: new Map<string, string | null>(f === undefined ? [] : [['f', f]])
});

let warned: string[] = [];
beforeEach(() => {
	warned = [];
	vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
		warned.push(args.map(String).join(' '));
	});
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});
const said = (code: string): number => warned.filter((w) => w.includes(code)).length;

type Setup = {
	backend?: VaryBackend<string>;
	now?: () => number;
	ttl?: number;
	evicted?: (sel: EvictSel, resources: readonly Resource[]) => Promise<void>;
	o?: Partial<StoresOptions>;
};

function store(s: Setup = {}): {
	store: CoreVaryStore<string>;
	stores: ReturnType<typeof vary_stores>;
	get(request: Request, owner?: Scope, signal?: AbortSignal): Promise<Got<string> | typeof STALE>;
} {
	const stores = vary_stores({
		owner: (name) =>
			name === 'f'
				? { prefix: 'f', recompute: (request: Request) => request.headers.get('x-f') ?? undefined }
				: undefined,
		build: () => 'b1',
		now: s.now,
		wait_until: () => null,
		...s.o
	});
	const st = stores.open<string>({
		name: 'test',
		backend: s.backend ?? memory_backend(),
		ttl: () => s.ttl ?? TTL,
		evicted: s.evicted
	});
	return {
		store: st,
		stores,
		get: (request, owner = scope(), signal = new AbortController().signal) =>
			st.get_in(RES, request, signal, owner)
	};
}

function ticket(got: Got<string> | typeof STALE): Ticket<string> {
	if (got === STALE || 'hit' in got) throw new Error(`no ticket: ${JSON.stringify(got)}`);
	const t = 'open' in got ? got.open : got.alone;
	if (t === null) throw new Error('a ticketless render');
	return t;
}

/** A backend whose puts (or reads, or marks) wait for the test to let them go. */
function gated(inner: VaryBackend<string>, shared = false) {
	const puts: {
		key: string;
		entry: VaryEntry<string>;
		o: PutOptions;
		go(): void;
		fail(e: unknown): void;
	}[] = [];
	const backend: VaryBackend<string> = {
		...inner,
		caps: { ...inner.caps, shared },
		put: (key, entry, o) =>
			new Promise<boolean>((resolve, reject) =>
				puts.push({
					key,
					entry,
					o,
					go: () => void inner.put(key, entry, o).then(resolve, reject),
					fail: reject
				})
			)
	};
	return { backend, puts };
}

/** Stores the page of value `f` (a leaf under the root's node), and returns its ticket's walk. */
async function stored(t: ReturnType<typeof store>, f: string, value = `page ${f}`): Promise<void> {
	const tk = ticket(await t.get(visit(f)));
	await tk.settle(value, reads(f), []);
}

describe('the walk, the flight and the store', () => {
	it('a request that misses, renders and stores is followed by hits', async () => {
		const t = store();
		const tk = ticket(await t.get(visit('a')));
		await tk.settle('A', reads('a'), []);
		expect(ticket_stored(tk)).toBe(true);
		expect(await t.get(visit('a'))).toEqual({ hit: 'A', walk: [['f', 'a']] });
	});

	it("a hit notes its walk's varies into the request's read set", async () => {
		const noted: [Request, unknown][] = [];
		const t = store({ o: { note: (request, walk) => noted.push([request, walk]) } });
		await stored(t, 'a');
		expect(noted).toEqual([]);
		const hit = visit('a');
		await t.get(hit);
		expect(noted).toEqual([[hit, [['f', 'a']]]]);
	});

	it('a leaf is keyed by every value of its walk', async () => {
		const t = store();
		await stored(t, 'a', 'A');
		await stored(t, 'b', 'B');
		expect(await t.get(visit('a'))).toEqual({ hit: 'A', walk: [['f', 'a']] });
		expect(await t.get(visit('b'))).toEqual({ hit: 'B', walk: [['f', 'b']] });
	});

	it('a page that read no keyed vary is one leaf at the root, served to every value', async () => {
		const t = store();
		const tk = ticket(await t.get(visit('a')));
		await tk.settle('ALL', reads(), []);
		expect(await t.get(visit('b'))).toEqual({ hit: 'ALL', walk: [] });
	});

	it('with a store whose reads lag its writes, concurrent first visits of one variant render once', async () => {
		const mem = memory_backend<string>();
		// a read never sees a write: the joiner must be served from the flight's own entries
		const t = store({ backend: { ...mem, get: async () => null } });
		const opener = ticket(await t.get(visit('a')));
		const joiner = t.get(visit('a'));
		await flush();
		await opener.settle('A', reads('a'), []);
		expect(await joiner).toEqual({ hit: 'A', walk: [['f', 'a']] });
		expect(t.store.running(RES, [])).toBe(0);
	});

	it('the joiners of an opener whose visitor left render for themselves', async () => {
		const t = store();
		const owner = scope();
		const opener = ticket(await t.get(visit('a'), owner));
		const joiner = t.get(visit('a'));
		await flush();
		owner.close();
		expect(await joiner).toEqual({ alone: null, walk: [] });
		expect(opener).toBeDefined();
	});

	it('a joiner of a streamed opener renders for itself when the headers leave', async () => {
		const t = store();
		const opener = ticket(await t.get(visit('a')));
		const joiner = t.get(visit('a'));
		await flush();
		ticket_headers_left(opener);
		const got = await joiner;
		expect(got !== STALE && 'alone' in got && got.alone !== null).toBe(true);
		expect(t.store.running(RES, [])).toBe(2);
	});

	it('a left stream is a cut render and is never stored', async () => {
		const backend = memory_backend<string>();
		const t = store({ backend });
		const owner = scope();
		const tk = ticket(await t.get(visit('a'), owner));
		owner.close();
		await tk.settle('A', reads('a'), []);
		expect(said('vary_settle_after_end')).toBe(1);
		expect(backend.peek(vary_key(RES, [['f', 'a']]))).toBeNull();
		expect(t.store.running(RES, [])).toBe(0);
	});

	it('a released joiner of a streamed opener stores the page when the opener\u2019s visitor left', async () => {
		const backend = memory_backend<string>();
		const t = store({ backend });
		const owner = scope();
		const opener = ticket(await t.get(visit('a'), owner));
		const joiner = t.get(visit('a'));
		await flush();
		ticket_headers_left(opener);
		const mine = ticket(await joiner);
		owner.close();
		await mine.settle('A', reads('a'), []);
		expect(backend.peek(vary_key(RES, [['f', 'a']]))?.kind).toBe('leaf');
	});

	it('a visitor who leaves while waiting at the cap gets STALE and holds nothing', async () => {
		const t = store({ o: { cap: 1 } });
		const opener = ticket(await t.get(visit('a')));
		ticket_headers_left(opener);
		const ac = new AbortController();
		const waiting = t.get(visit('a'), scope(), ac.signal);
		await flush();
		ac.abort();
		expect(await waiting).toBe(STALE);
		expect(t.store.running(RES, [])).toBe(1);
	});

	it('a visitor who already left gets STALE and starts no render', async () => {
		const t = store();
		// (a value the owner cannot recompute: the call's own render, with no flight to join)
		await stored(t, 'a');
		const left = new AbortController();
		left.abort();
		let renders = 0;
		const got = await t.store.share(RES, visit(), left.signal, () => {
			renders++;
		});
		expect(got).toBe(STALE);
		expect(renders).toBe(0);
	});

	it('visitors arriving one by one after each streamed opener\u2019s headers leave never run more than STREAM_RENDERS_PER_KEY renders of the key', async () => {
		const t = store();
		const opener = ticket(await t.get(visit('a')));
		const joiners = Array.from({ length: STREAM_RENDERS_PER_KEY }, () => t.get(visit('a')));
		await flush();
		ticket_headers_left(opener);
		await flush();
		expect(t.store.running(RES, [])).toBe(STREAM_RENDERS_PER_KEY);
		let waiting = 0;
		for (const j of joiners) {
			const out = await Promise.race([j, flush().then(() => 'waits' as const)]);
			if (out === 'waits') waiting++;
		}
		expect(waiting).toBe(1);
		await opener.settle(null, reads('a'), []);
		await flush();
		expect(t.store.running(RES, [])).toBe(STREAM_RENDERS_PER_KEY);
	});

	it(`a fifth concurrent final miss of one value vector waits for a render to end`, async () => {
		const t = store();
		await stored(t, 'a');
		const tickets: Ticket<string>[] = [];
		// no value of f its owner can recompute: each is a final miss under the root's node
		for (let i = 0; i < STREAM_RENDERS_PER_KEY; i++) tickets.push(ticket(await t.get(visit())));
		const fifth = t.get(visit());
		await flush();
		let heard = false;
		void fifth.then(() => (heard = true));
		await flush();
		expect(heard).toBe(false);
		await tickets[0]!.settle('U', reads('a'), []);
		const got = await fifth;
		expect(got !== STALE && 'alone' in got && got.alone !== null).toBe(true);
		for (const tk of tickets.slice(1)) await tk.settle(null, reads('a'), []);
		await ticket(got).settle(null, reads('a'), []);
		expect(t.store.running(RES, [])).toBe(0);
	});

	it('final misses that all arrive at once never run more than STREAM_RENDERS_PER_KEY renders of the key', async () => {
		const t = store();
		await stored(t, 'a');
		const calls = Array.from({ length: STREAM_RENDERS_PER_KEY + 2 }, () => t.get(visit()));
		await flush();
		expect(t.store.running(RES, [])).toBe(STREAM_RENDERS_PER_KEY);
		const opened: Ticket<string>[] = [];
		for (const call of calls.slice(0, STREAM_RENDERS_PER_KEY)) opened.push(ticket(await call));
		for (const tk of opened) await tk.settle(null, reads('a'), []);
		for (const call of calls.slice(STREAM_RENDERS_PER_KEY))
			await ticket(await call).settle(null, reads('a'), []);
		expect(t.store.running(RES, [])).toBe(0);
	});

	it('the render count returns to 0 when a render throws, its visitor cancels, or its commit hangs', async () => {
		const thrown = store();
		const tk = ticket(await thrown.get(visit('a')));
		await tk.settle(Promise.reject(new Error('the render threw')), reads('a'), []);
		expect(thrown.store.running(RES, [])).toBe(0);

		const cancelled = store();
		const owner = scope();
		ticket(await cancelled.get(visit('a'), owner));
		expect(cancelled.store.running(RES, [])).toBe(1);
		owner.close();
		expect(cancelled.store.running(RES, [])).toBe(0);

		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
		const g = gated(memory_backend());
		const hangs = store({ backend: g.backend });
		const kept = ticket(await hangs.get(visit('a'))).settle('A', reads('a'), []);
		await flush();
		expect(g.puts.length).toBeGreaterThan(0);
		expect(hangs.store.running(RES, [])).toBe(1);
		await vi.advanceTimersByTimeAsync(COMMIT_TIMEOUT_MS * 2);
		await kept;
		expect(hangs.store.running(RES, [])).toBe(0);
	});

	it('a commit against a backend that never answers ends its ticket within twice the commit timeout, and its joiners render', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
		const g = gated(memory_backend());
		const t = store({ backend: g.backend });
		const opener = ticket(await t.get(visit('a')));
		const joiner = t.get(visit('a'));
		await flush();
		void opener.settle('A', reads('a'), []);
		await vi.advanceTimersByTimeAsync(COMMIT_TIMEOUT_MS * 2);
		// the commit's evict again let the joiner go: it walks again, and renders with a flight of its own
		const got = await joiner;
		expect(got !== STALE && 'open' in got).toBe(true);
		expect(said('vary_commit_unproved')).toBe(1);
	});
});

describe('the fence and the evict', () => {
	it('a GET after a clear is not served the page from before it while that page’s take-back is still out past its ticket’s end', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
		const g = gated(memory_backend());
		const held: (() => void)[] = [];
		let evicts = 0;
		const backend: VaryBackend<string> = {
			...g.backend,
			evict: (sel) =>
				++evicts === 1
					? g.backend.evict(sel)
					: new Promise((resolve) => held.push(() => resolve(g.backend.evict(sel))))
		};
		const t = store({ backend });
		const tk = ticket(await t.get(visit('a')));
		const kept = tk.settle('before the clear', reads('a'), []);
		await flush();
		expect(g.puts.length).toBeGreaterThan(0);
		await t.store.evict({ resource: RES });
		await vi.advanceTimersByTimeAsync(COMMIT_TIMEOUT_MS * 2);
		// the first evict is given up at vary_evict's deadline (its page doubted), and the second waits for the puts
		expect(held.length).toBe(1);
		for (const p of g.puts) p.go();
		await flush();
		const got = await t.get(visit('a'));
		for (const go of held.splice(0)) go();
		await flush();
		for (const go of held.splice(0)) go();
		await kept;
		expect(got).not.toEqual({ hit: 'before the clear', walk: [['f', 'a']] });
	});

	it('a GET after a clear is not served the page from before it when that page’s put lands after its ticket’s end and its take-back', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
		const g = gated(memory_backend());
		const t = store({ backend: g.backend });
		const tk = ticket(await t.get(visit('a')));
		const kept = tk.settle('before the clear', reads('a'), []);
		await flush();
		expect(g.puts.length).toBeGreaterThan(0);
		await t.store.evict({ resource: RES });
		await vi.advanceTimersByTimeAsync(COMMIT_TIMEOUT_MS * 2);
		// the ticket has ended, its puts still out
		expect(t.store.running(RES, [])).toBe(0);
		for (const p of g.puts.splice(0)) p.go();
		await flush();
		const got = await t.get(visit('a'));
		await vi.advanceTimersByTimeAsync(COMMIT_TIMEOUT_MS * 2);
		await kept;
		expect(got).not.toEqual({ hit: 'before the clear', walk: [['f', 'a']] });
	});

	it('the platform keeps a take-back alive past its ticket’s end, until its last evict answered', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
		const g = gated(memory_backend());
		const kept_alive: { done: boolean }[] = [];
		const t = store({
			backend: g.backend,
			o: {
				wait_until: () => (work) => {
					const k = { done: false };
					kept_alive.push(k);
					void work.finally(() => (k.done = true));
				}
			}
		});
		const tk = ticket(await t.get(visit('a')));
		const kept = tk.settle('before the clear', reads('a'), []);
		await flush();
		await t.store.evict({ resource: RES });
		await vi.advanceTimersByTimeAsync(COMMIT_TIMEOUT_MS * 2);
		await kept;
		expect(t.store.running(RES, [])).toBe(0);
		expect(kept_alive.some((k) => !k.done)).toBe(true);
		for (const p of g.puts.splice(0)) p.go();
		await flush();
		expect(kept_alive.every((k) => k.done)).toBe(true);
	});

	it('a put that never answers keeps its page out of hits and its commits refused: fresh renders, never a stale page', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
		const g = gated(memory_backend());
		const t = store({ backend: g.backend });
		const tk = ticket(await t.get(visit('a')));
		const kept = tk.settle('before the clear', reads('a'), []);
		await flush();
		await t.store.evict({ resource: RES });
		await vi.advanceTimersByTimeAsync(COMMIT_TIMEOUT_MS * 2);
		await kept;
		// the puts still out never answer
		const out = g.puts.length;
		const next = ticket(await t.get(visit('a')));
		await next.settle('after the clear', reads('a'), []);
		expect(ticket_stored(next)).toBe(false);
		expect(g.puts.length).toBe(out);
		const got = await t.get(visit('a'));
		expect(got !== STALE && 'open' in got).toBe(true);
	});

	it('a store that has ended sends no evict for a take-back still waiting on its puts', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
		const g = gated(memory_backend());
		let evicts = 0;
		const backend: VaryBackend<string> = {
			...g.backend,
			evict: (sel) => (evicts++, g.backend.evict(sel))
		};
		const t = store({ backend });
		const tk = ticket(await t.get(visit('a')));
		const kept = tk.settle('before the clear', reads('a'), []);
		await flush();
		await t.store.evict({ resource: RES });
		await vi.advanceTimersByTimeAsync(COMMIT_TIMEOUT_MS * 2);
		await kept;
		const before = evicts;
		t.stores.scope.close();
		for (const p of g.puts.splice(0)) p.go();
		await flush();
		expect(evicts).toBe(before);
	});

	it('a render begun before an evict stores nothing after it, for every walk of the resource', async () => {
		const backend = memory_backend<string>();
		const t = store({ backend });
		await stored(t, 'a');
		const root = ticket(await t.get(visit('b')));
		await t.store.evict({ resource: RES });
		await root.settle('B', reads('b'), []);
		expect(ticket_stored(root)).toBe(false);
		expect(backend.peek(vary_key(RES, []))).toBeNull();
		expect(backend.peek(vary_key(RES, [['f', 'b']]))).toBeNull();
		expect(t.store.moved).toBe(1);
	});

	it('an evict reaches every leaf of the resource, and a tag purge every edge copy', async () => {
		const backend = memory_backend<string>();
		const purged: EvictSel[] = [];
		const t = store({
			backend,
			evicted: async (sel) => {
				purged.push(sel);
			}
		});
		await stored(t, 'a');
		await stored(t, 'b');
		const sel = { resource: RES };
		expect(await t.store.evict(sel)).toEqual([RES]);
		expect(backend.peek(vary_key(RES, [['f', 'a']]))).toBeNull();
		expect(backend.peek(vary_key(RES, [['f', 'b']]))).toBeNull();
		expect(purged).toEqual([sel]);
		// handed exactly as evict was given it
		expect(purged[0]).toBe(sel);
	});

	it('evicted receives the selector evict was given, inbound mark included', async () => {
		const got: EvictSel[] = [];
		const t = store({ evicted: async (sel) => void got.push(sel) });
		const sel = { tags: ['t1'], inbound: true as const };
		await t.store.evict(sel);
		expect(got[0]).toBe(sel);
	});

	it('an evicted hook that throws is said and the origin evict stands', async () => {
		const backend = memory_backend<string>();
		const t = store({
			backend,
			evicted: async () => {
				throw new Error('the purge failed');
			}
		});
		await stored(t, 'a');
		await t.store.evict({ resource: RES });
		expect(said('vary_evicted_failed')).toBe(1);
		expect(backend.peek(vary_key(RES, [['f', 'a']]))).toBeNull();
	});

	it('a kill switch evicts a stored leaf at origin by its og.v tag', async () => {
		const backend = memory_backend<string>();
		const t = store({ backend });
		await stored(t, 'a');
		await t.stores.evict({ tags: [vary_tag('f')] });
		expect(backend.peek(vary_key(RES, [['f', 'a']]))).toBeNull();
	});

	it('a leaf put after a concurrent evict is purged from the edge as well', async () => {
		const g = gated(memory_backend());
		const purged: EvictSel[] = [];
		const t = store({ backend: g.backend, evicted: async (sel) => void purged.push(sel) });
		const tk = ticket(await t.get(visit('a')));
		const kept = tk.settle('A', reads('a'), []);
		await flush();
		void t.store.evict({ resource: RES });
		await flush();
		for (const p of g.puts) p.go();
		await kept;
		// the app's evict, and the commit's own two: each purges the edges
		expect(purged.length).toBe(3);
	});

	it('a commit whose walk\u2019s node was evicted since its walk writes the node again', async () => {
		const mem = memory_backend<string>();
		const held: (() => void)[] = [];
		let hold = false;
		const backend: VaryBackend<string> = {
			...mem,
			get: (k) =>
				hold && k === vary_key(RES, [['f', 'b']])
					? new Promise((r) => held.push(() => void mem.get(k).then(r)))
					: mem.get(k)
		};
		const t = store({ backend });
		await stored(t, 'a');
		hold = true;
		// walked through the root's node, its leaf read still out
		const late = t.get(visit('b'));
		await flush();
		await t.store.evict({ resource: RES });
		for (const go of held) go();
		hold = false;
		const tk = ticket(await late);
		await tk.settle('B', reads('b'), []);
		expect(mem.peek(vary_key(RES, []))?.kind).toBe('node');
		expect(await t.get(visit('b'))).toEqual({ hit: 'B', walk: [['f', 'b']] });
	});

	it('an evict in another process during a render leaves nothing stored', async () => {
		const mem = memory_backend<string>();
		const backend = { ...mem, caps: { ...mem.caps, shared: true } };
		const one = store({ backend });
		const two = store({ backend });
		const tk = ticket(await one.get(visit('a')));
		await two.store.evict({ resource: RES });
		await tk.settle('A', reads('a'), []);
		expect(ticket_stored(tk)).toBe(false);
		expect(mem.peek(vary_key(RES, [['f', 'a']]))).toBeNull();
	});

	it('an evict in a process whose clock runs behind still fences a render in one whose clock runs ahead', async () => {
		const mem = memory_backend<string>();
		const backend = { ...mem, caps: { ...mem.caps, shared: true } };
		const ahead = store({ backend, now: () => Date.now() + 3_600_000 });
		const behind = store({ backend, now: () => Date.now() - 3_600_000 });
		const tk = ticket(await ahead.get(visit('a')));
		await behind.store.evict({ resource: RES });
		await tk.settle('A', reads('a'), []);
		expect(ticket_stored(tk)).toBe(false);
	});

	it('a re-evict\u2019s done mark does not end another evict\u2019s running mark', async () => {
		const mem = memory_backend<string>();
		let held: (() => void) | null = null;
		const backend: VaryBackend<string> = {
			...mem,
			caps: { ...mem.caps, shared: true },
			// the app's evict's backend step waits: its mark says running meanwhile
			evict: (sel) =>
				held === null && 'ids' in sel
					? new Promise((r) => (held = () => void mem.evict(sel).then(r)))
					: mem.evict(sel)
		};
		const t = store({ backend });
		const tk = ticket(await t.get(visit('a')));
		const app = t.store.evict({ resource: RES });
		await flush();
		const marks = async () => {
			const out: string[] = [];
			for (const k of ['og.ev.page\0h\0/p', 'og.ev.*']) {
				const v = await mem.meta.get(k);
				if (v !== null) out.push(v[0]!);
			}
			return out;
		};
		expect(await marks()).toEqual(['r']);
		// another evict of the resource runs and ends inside the app's
		await t.store.evict({ resource: RES });
		expect(await marks()).toEqual(['r']);
		held!();
		await app;
		expect(await marks()).toEqual(['d']);
		await tk.settle(null, reads('a'), []);
	});

	/** A shared backend whose evict marks end by `now`, as a backend's own ttl ends them. */
	const clocked_marks = (now: () => number): VaryBackend<string> => {
		const mem = memory_backend<string>({ now });
		const marks = new Map<string, { value: string; until: number }>();
		const meta: MetaStore = {
			get: async (key) => {
				const m = marks.get(key);
				return m !== undefined && now() < m.until ? m.value : null;
			},
			put: async (key, value, o) => {
				marks.set(key, { value, until: now() + o.ttl * 1000 });
				return true;
			},
			delete: async (key) => marks.delete(key)
		};
		return { ...mem, meta, caps: { ...mem.caps, shared: true } };
	};

	it('an evict whose process died fences the other processes for a minute, then stops', async () => {
		let now = 1_000_000;
		const backend = clocked_marks(() => now);
		const dying = store({ backend: { ...backend, evict: () => new Promise(() => {}) } });
		// the dying process's evict is given up at its deadline, and its running mark stays
		void dying.store.evict({ resource: RES }).catch(() => {});
		await flush();
		const other = store({ backend, now: () => now });
		now += 30_000;
		const fenced = ticket(await other.get(visit('a')));
		await fenced.settle('A', reads('a'), []);
		expect(ticket_stored(fenced)).toBe(false);
		now += 31_000;
		const free = ticket(await other.get(visit('a')));
		await free.settle('A', reads('a'), []);
		expect(ticket_stored(free)).toBe(true);
	});

	it("a render open across the day an evict's done mark is kept stores nothing", async () => {
		const day = 86_400_000;
		let now = 1_000_000;
		const backend = clocked_marks(() => now);
		const t = store({ backend, now: () => now, ttl: 3 * day });
		await t.store.evict({ resource: RES });
		const within = ticket(await t.get(visit('a')));
		now += day - 1_000;
		await within.settle('A', reads('a'), []);
		expect(ticket_stored(within)).toBe(true);
		await t.store.evict({ resource: RES });
		const across = ticket(await t.get(visit('a')));
		now += day + 1_000;
		await across.settle('A', reads('a'), []);
		expect(ticket_stored(across)).toBe(false);
	});

	it('an evict never ends a running mark another evict wrote since it began', async () => {
		const mem = memory_backend<string>();
		const held: (() => void)[] = [];
		const holding = (): VaryBackend<string> => ({
			...mem,
			caps: { ...mem.caps, shared: true },
			evict: (sel) => new Promise((r) => held.push(() => void mem.evict(sel).then(r)))
		});
		const first = store({ backend: holding() });
		const second = store({ backend: holding() });
		const mark = async () => (await mem.meta.get('og.ev.page\0h\0/p'))?.[0];
		const a = first.store.evict({ resource: RES });
		await flush();
		const b = second.store.evict({ resource: RES });
		await flush();
		held[0]!();
		await a;
		expect(await mark()).toBe('r');
		held[1]!();
		await b;
	});

	it('an evict whose mark write fails rejects after evicting', async () => {
		const mem = memory_backend<string>();
		const t = store({ backend: mem });
		await stored(t, 'a');
		const backend: VaryBackend<string> = {
			...mem,
			caps: { ...mem.caps, shared: true },
			meta: { ...mem.meta, put: async () => false }
		};
		const shared = store({ backend });
		await expect(shared.store.evict({ resource: RES })).rejects.toThrow(/evict mark/);
		expect(mem.peek(vary_key(RES, [['f', 'a']]))).toBeNull();
	});

	it('an evict whose mark write throws is tried three times, still evicts, and rejects with the error', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
		const mem = memory_backend<string>();
		await stored(store({ backend: mem }), 'a');
		let tries = 0;
		const backend: VaryBackend<string> = {
			...mem,
			caps: { ...mem.caps, shared: true },
			meta: {
				...mem.meta,
				put: async () => {
					tries++;
					throw new Error('the meta store is down');
				}
			}
		};
		const out = store({ backend })
			.store.evict({ resource: RES })
			.then(
				() => null,
				(e: unknown) => e
			);
		await vi.advanceTimersByTimeAsync(vary_mark.deadline);
		expect(String(await out)).toMatch(/the meta store is down/);
		expect(tries).toBe(vary_mark.attempts);
		expect(mem.peek(vary_key(RES, [['f', 'a']]))).toBeNull();
	});

	it('an evict whose mark read fails still evicts, and leaves its running mark to its short ttl', async () => {
		const mem = memory_backend<string>();
		await stored(store({ backend: mem }), 'a');
		const backend: VaryBackend<string> = {
			...mem,
			caps: { ...mem.caps, shared: true },
			meta: {
				...mem.meta,
				get: async () => {
					throw new Error('the meta store is down');
				}
			}
		};
		await store({ backend }).store.evict({ resource: RES });
		expect(mem.peek(vary_key(RES, [['f', 'a']]))).toBeNull();
		expect((await mem.meta.get('og.ev.page\0h\0/p'))?.[0]).toBe('r');
	});

	it('a ticket whose mark read fails stores nothing and says vary_commit_unproved', async () => {
		const mem = memory_backend<string>();
		let fail = false;
		const backend: VaryBackend<string> = {
			...mem,
			caps: { ...mem.caps, shared: true },
			meta: {
				...mem.meta,
				get: async (k) => {
					if (fail) throw new Error('the meta store is down');
					return mem.meta.get(k);
				}
			}
		};
		const t = store({ backend });
		const tk = ticket(await t.get(visit('a')));
		fail = true;
		await tk.settle('A', reads('a'), []);
		expect(ticket_stored(tk)).toBe(false);
		expect(said('vary_commit_unproved')).toBe(1);
		expect(mem.peek(vary_key(RES, [['f', 'a']]))).toBeNull();
	});

	it('a ticket whose mark read fails as it opens, and whose render keeps nothing, leaves nothing unhandled', async () => {
		const mem = memory_backend<string>();
		const backend: VaryBackend<string> = {
			...mem,
			caps: { ...mem.caps, shared: true },
			meta: {
				...mem.meta,
				get: async () => {
					throw new Error('the meta store is down');
				}
			}
		};
		const unhandled: unknown[] = [];
		const heard = (e: unknown) => void unhandled.push(e);
		process.on('unhandledRejection', heard);
		try {
			const t = store({ backend });
			const tk = ticket(await t.get(visit('a')));
			await tk.settle(null, reads('a'), []);
			await flush();
			expect(ticket_stored(tk)).toBe(false);
			expect(unhandled).toEqual([]);
		} finally {
			process.off('unhandledRejection', heard);
		}
	});

	it('a store under continuous tag evicts reports its moved streak', async () => {
		const t = store();
		for (let i = 0; i < VARY_MOVED_STREAK + 2; i++) {
			const tk = ticket(await t.get(visit('a')));
			await t.store.evict({ tags: ['t'] });
			await tk.settle('A', reads('a'), []);
		}
		expect(t.store.moved).toBe(VARY_MOVED_STREAK + 2);
		expect(said('vary_commit_moved_streak')).toBe(1);
	});
});

describe('the commit', () => {
	it('a commit timed out during its fence read sends no put', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
		const mem = memory_backend<string>();
		const hung: (() => void)[] = [];
		let hang = false;
		let puts = 0;
		const backend: VaryBackend<string> = {
			...mem,
			caps: { ...mem.caps, shared: true },
			put: (k, e, o) => {
				puts++;
				return mem.put(k, e, o);
			},
			meta: {
				...mem.meta,
				get: (k) =>
					hang ? new Promise((r) => hung.push(() => void mem.meta.get(k).then(r))) : mem.meta.get(k)
			}
		};
		const t = store({ backend });
		const tk = ticket(await t.get(visit('a')));
		await flush();
		hang = true;
		const kept = tk.settle('A', reads('a'), []);
		await flush();
		expect(hung.length).toBeGreaterThan(0);
		await vi.advanceTimersByTimeAsync(COMMIT_TIMEOUT_MS);
		hang = false;
		for (const go of hung) go();
		await kept;
		await flush();
		expect(puts).toBe(0);
		expect(said('vary_commit_unproved')).toBe(1);
	});

	it('a commit whose put rejected evicts again and says vary_commit_unproved', async () => {
		const g = gated(memory_backend());
		const purged: EvictSel[] = [];
		const t = store({ backend: g.backend, evicted: async (sel) => void purged.push(sel) });
		const tk = ticket(await t.get(visit('a')));
		const kept = tk.settle('A', reads('a'), []);
		await flush();
		for (const p of g.puts) p.fail(new Error('the backend answered 500'));
		await kept;
		expect(said('vary_commit_unproved')).toBe(1);
		expect(purged.length).toBe(2);
	});

	it('a commit whose put rejected and whose evict again cannot write its mark still ends, said once', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
		const g = gated(memory_backend(), true);
		const backend: VaryBackend<string> = {
			...g.backend,
			meta: { ...g.backend.meta, put: async () => false }
		};
		const t = store({ backend });
		const tk = ticket(await t.get(visit('a')));
		const kept = tk.settle('A', reads('a'), []).then(
			() => 'ended',
			(e: unknown) => e
		);
		await flush();
		for (const p of g.puts) p.fail(new Error('the backend answered 500'));
		await vi.advanceTimersByTimeAsync(2 * vary_mark.deadline);
		expect(await kept).toBe('ended');
		expect(ticket_stored(tk)).toBe(false);
		expect(said('vary_commit_unproved')).toBe(1);
	});

	it('a page whose entry comes only after its commit timed out is never put', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
		const mem = memory_backend<string>();
		let puts = 0;
		const backend: VaryBackend<string> = {
			...mem,
			put: (k, e, o) => {
				puts++;
				return mem.put(k, e, o);
			}
		};
		const t = store({ backend });
		const tk = ticket(await t.get(visit()));
		const entry = Promise.withResolvers<string | null>();
		const kept = tk.settle(entry.promise, reads(), []);
		await vi.advanceTimersByTimeAsync(COMMIT_TIMEOUT_MS);
		await kept;
		entry.resolve('ALL');
		await flush();
		expect(puts).toBe(0);
		expect(said('vary_commit_unproved')).toBe(1);
		expect(warned.find((w) => w.includes('vary_commit_unproved'))).toMatch(/\(timeout\)/);
	});

	it('a commit whose entry comes only after it timed out reads nothing more from the backend', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
		let late = false;
		let late_reads = 0;
		const counted =
			<A extends unknown[], R>(f: (...a: A) => R) =>
			(...a: A): R => {
				if (late) late_reads++;
				return f(...a);
			};
		// (unshared, the node is read; shared, the evict marks first)
		for (const shared of [false, true]) {
			const mem = memory_backend<string>();
			const backend: VaryBackend<string> = {
				...mem,
				caps: { ...mem.caps, shared },
				get: counted((key: string) => mem.get(key)),
				meta: { ...mem.meta, get: counted((key: string) => mem.meta.get(key)) }
			};
			const t = store({ backend });
			const tk = ticket(await t.get(visit('a')));
			const entry = Promise.withResolvers<string | null>();
			const kept = tk.settle(entry.promise, reads('a'), []);
			await vi.advanceTimersByTimeAsync(COMMIT_TIMEOUT_MS);
			await kept;
			late = true;
			entry.resolve('A');
			await flush();
			late = false;
		}
		expect(late_reads).toBe(0);
	});

	it('a platform whose waitUntil throws: the commit runs on by itself and stores the page', async () => {
		const t = store({
			o: {
				wait_until: () => () => {
					throw new Error('waitUntil called outside a request');
				}
			}
		});
		const tk = ticket(await t.get(visit('a')));
		await tk.settle('A', reads('a'), []);
		expect(ticket_stored(tk)).toBe(true);
		expect(await t.get(visit('a'))).toMatchObject({ hit: 'A' });
	});

	it('a NotWritten put is said and takes no re-evict', async () => {
		const g = gated(memory_backend());
		const purged: EvictSel[] = [];
		const t = store({ backend: g.backend, evicted: async (sel) => void purged.push(sel) });
		const tk = ticket(await t.get(visit()));
		const kept = tk.settle('ALL', reads(), []);
		await flush();
		for (const p of g.puts)
			p.fail(Object.assign(new Error('too big'), { written: false as const }));
		await kept;
		expect(said('vary_commit_unproved')).toBe(1);
		expect(purged.length).toBe(0);
	});

	it('a render that outlived its ttl stores nothing, evicts nothing, and says render_outlived_ttl', async () => {
		let now = 1_000_000;
		const backend = memory_backend<string>();
		const purged: EvictSel[] = [];
		const t = store({
			backend,
			now: () => now,
			ttl: 1000,
			evicted: async (sel) => void purged.push(sel)
		});
		const tk = ticket(await t.get(visit('a')));
		now += 1000;
		await tk.settle('A', reads('a'), []);
		expect(ticket_stored(tk)).toBe(false);
		expect(purged.length).toBe(0);
		expect(said('render_outlived_ttl')).toBe(1);
	});

	it('a render that read a vary at its changesAt stores nothing and says nothing: the value ends now, the render was not slow', async () => {
		const now = 1_000_000;
		const t = store({
			backend: memory_backend<string>({ now: () => now }),
			now: () => now,
			o: {
				owner: (name) =>
					name === 'f'
						? {
								prefix: 'f',
								recompute: (r: Request) => r.headers.get('x-f') ?? undefined,
								changesAt: () => now
							}
						: undefined
			}
		});
		const tk = ticket(await t.get(visit('a')));
		await tk.settle('A', reads('a'), []);
		expect(ticket_stored(tk)).toBe(false);
		expect(said('render_outlived_ttl')).toBe(0);
	});

	it('a page whose render took 40 s is stale 40 s earlier than one that rendered instantly', async () => {
		let now = 1_000_000;
		const backend = memory_backend<string>({ now: () => now });
		const t = store({ backend, now: () => now, ttl: 60_000 });
		const tk = ticket(await t.get(visit('a')));
		now += 40_000;
		await tk.settle('A', reads('a'), []);
		const leaf = backend.peek(vary_key(RES, [['f', 'a']]))!;
		if (leaf.kind !== 'leaf') throw new Error('no leaf');
		expect(leaf.expires).toBe(1_000_000 + 60_000);
		expect(leaf.read).toBe(1_000_000);
		expect(leaf.written).toBe(1_040_000);
	});

	it('a leaf written late in its node\u2019s life is reachable until it ends: the commit writes the node again', async () => {
		let now = 1_000_000;
		const backend = memory_backend<string>({ now: () => now });
		const t = store({ backend, now: () => now, ttl: 60_000 });
		await stored(t, 'a');
		now += 40_000;
		await stored(t, 'b', 'B');
		expect(backend.peek(vary_key(RES, [['f', 'b']]))!.expires).toBe(1_100_000);
		// past the end of the node the first commit wrote, inside the second leaf's life
		now += 30_000;
		expect(await t.get(visit('b'))).toEqual({ hit: 'B', walk: [['f', 'b']] });
	});

	it('a leaf whose changesAt is 10 s away is never served past it, on memory', async () => {
		let now = 1_000_000;
		const backend = memory_backend<string>({ now: () => now });
		const t = store({
			backend,
			now: () => now,
			o: {
				owner: (name) =>
					name === 'f'
						? {
								prefix: 'f',
								recompute: (r: Request) => r.headers.get('x-f') ?? undefined,
								changesAt: () => now + 10_000
							}
						: undefined
			}
		});
		const tk = ticket(await t.get(visit('a')));
		await tk.settle('A', reads('a'), []);
		expect(backend.peek(vary_key(RES, [['f', 'a']]))!.expires).toBe(1_010_000);
		now += 10_000;
		const got = await t.get(visit('a'));
		expect(got !== STALE && 'hit' in got).toBe(false);
	});

	it('a streamed page whose leaf expired is stored again by the next whole stream', async () => {
		let now = 1_000_000;
		const backend = memory_backend<string>({ now: () => now });
		const t = store({ backend, now: () => now, ttl: 1000 });
		await stored(t, 'a', 'old');
		now += 1000;
		const tk = ticket(await t.get(visit('a')));
		await tk.settle('new', reads('a'), []);
		expect(ticket_stored(tk)).toBe(true);
		expect(await t.get(visit('a'))).toEqual({ hit: 'new', walk: [['f', 'a']] });
	});

	it('a leaf whose ifOlderThan put was refused is not in the flight\u2019s stored entries', async () => {
		const mem = memory_backend<string>();
		const t = store({ backend: mem });
		const first = ticket(await t.get(visit('a')));
		const joiner = t.get(visit('a'));
		await flush();
		// another process's render that began later stores first
		await new Promise((r) => setTimeout(r, 2));
		await stored(store({ backend: mem }), 'a', 'later');
		await first.settle('earlier', reads('a'), []);
		expect(await joiner).toEqual({ hit: 'later', walk: [['f', 'a']] });
	});

	it('a streamed page whose etag promise rejects stores nothing and says vary_commit_unproved', async () => {
		const backend = memory_backend<string>();
		const t = store({ backend });
		const tk = ticket(await t.get(visit('a')));
		await tk.settle(Promise.reject(new Error('the hash failed')), reads('a'), []);
		expect(backend.peek(vary_key(RES, [['f', 'a']]))).toBeNull();
		expect(said('vary_commit_unproved')).toBe(1);
	});
});

describe('keys', () => {
	it('two remote payloads that share a backend key never serve each other\u2019s answer', async () => {
		const mem = memory_backend<string>();
		const keys: string[] = [];
		const backend: VaryBackend<string> = {
			...mem,
			caps: { ...mem.caps, maxKeyBytes: 64 },
			put: (k, e, o) => {
				keys.push(k);
				return mem.put(k, e, o);
			}
		};
		const t = store({ backend });
		const long = 'x'.repeat(200);
		const one: Resource = { kind: 'remote', id: `${long}1`, host: 'h' };
		const two: Resource = { kind: 'remote', id: `${long}2`, host: 'h' };
		for (const [res, value] of [
			[one, 'one'],
			[two, 'two']
		] as const) {
			const tk = ticket(await t.store.get_in(res, visit(), new AbortController().signal, scope()));
			await tk.settle(value, reads(), []);
		}
		expect(new Set(keys).size).toBe(2);
		for (const k of keys) expect(Buffer.byteLength(k)).toBeLessThanOrEqual(64);
		const signal = new AbortController().signal;
		expect(await t.store.get_in(one, visit(), signal, scope())).toEqual({ hit: 'one', walk: [] });
		expect(await t.store.get_in(two, visit(), signal, scope())).toEqual({ hit: 'two', walk: [] });
	});
});

describe('the read-only walk and the memory backend', () => {
	it('walk reads the varies down to the deepest node and writes nothing', async () => {
		const backend = memory_backend<string>();
		const t = store({ backend });
		expect(await t.store.walk(RES, visit('a'))).toBeNull();
		await stored(t, 'a');
		const before = await backend.size!();
		const w = await t.store.walk(RES, visit('b'));
		expect(w?.names).toEqual(['f']);
		expect(w?.get('f')).toBe('b');
		expect(await backend.size!()).toEqual(before);
		expect(t.store.flying(RES, [['f', 'b']])).toBe(false);
	});

	it('the memory backend lists a resource\u2019s keys, weighs what it holds and clears', async () => {
		const backend = memory_backend<string>();
		const t = store({ backend });
		await stored(t, 'a');
		const keys: string[] = [];
		for await (const k of backend.keys!(RES.id)) keys.push(k);
		expect(keys.sort()).toEqual([vary_key(RES, []), vary_key(RES, [['f', 'a']])].sort());
		expect((await backend.size!()).entries).toBe(2);
		backend.clear();
		expect((await backend.size!()).entries).toBe(0);
	});

	it('a put heavier than the memory backend can hold is NotWritten', async () => {
		const backend = memory_backend<string>({ max: 1, weigh: () => 2 });
		const t = store({ backend });
		const tk = ticket(await t.get(visit()));
		await tk.settle('ALL', reads(), []);
		expect(ticket_stored(tk)).toBe(false);
		expect(said('vary_commit_unproved')).toBe(1);
	});
});

describe('the vary store against a key write window, and per-value schedules', () => {
	it('a refused evict mark is tried again in the key\u2019s next write window, not inside it (#153)', async () => {
		vi.useFakeTimers();
		const mem = memory_backend<string>();
		const at: number[] = [];
		const backend: VaryBackend<string> = {
			...mem,
			caps: { ...mem.caps, shared: true, keyWritesPerSec: 1 },
			meta: {
				...mem.meta,
				put: async () => {
					at.push(Date.now());
					return false;
				}
			}
		};
		const t = store({ backend, now: () => Date.now() });
		const out = t.store.evict({ resource: RES }).then(
			() => 'evicted',
			() => 'rejected'
		);
		await vi.advanceTimersByTimeAsync(5_000);
		expect(await out).toBe('rejected');
		expect(at.length).toBe(3);
		expect(at[1]! - at[0]!).toBeGreaterThanOrEqual(1_000);
		expect(at[2]! - at[1]!).toBeGreaterThanOrEqual(1_000);
	});

	it('a node a later-ending value wrote outlives an earlier value\u2019s change: that value renders without storing until the node ends, and no visitor gets another value\u2019s page (#152)', async () => {
		let now = 1_000_000;
		const backend = memory_backend<string>({ now: () => now });
		const ends: Record<string, number> = { a: now + 10_000, b: now + 60_000 };
		const t = store({
			backend,
			now: () => now,
			o: {
				owner: (name) =>
					name === 'f'
						? {
								prefix: 'f',
								recompute: (r: Request) => r.headers.get('x-f') ?? undefined,
								changesAt: (_n: string, v: string) => ends[v]
							}
						: undefined
			}
		});
		await stored(t, 'b');
		expect(backend.peek(vary_key(RES, []))!.expires).toBe(1_060_000);
		now += 20_000;
		// a's schedule ended: its page no longer reads f, but the node still names it
		const tk = ticket(await t.get(visit('a')));
		await tk.settle('page without f', reads(), []);
		expect(ticket_stored(tk)).toBe(false);
		const again = await t.get(visit('a'));
		expect(again !== STALE && 'hit' in again).toBe(false);
		expect(await t.get(visit('b'))).toEqual({ hit: 'page b', walk: [['f', 'b']] });
	});
});

describe('an evict the backend did not confirm', () => {
	const refuse = async (): Promise<never> => {
		throw new Error('ERR connection reset');
	};
	const never = <T>(): Promise<T> => new Promise<T>(() => {});
	const is_hit = (got: Got<string> | typeof STALE, value: string): boolean =>
		got !== STALE && 'hit' in got && got.hit === value;
	/** A memory backend whose evict answers as `mode` says when it is called. */
	function answering() {
		const inner = memory_backend<string>();
		const mode: { evict: 'ok' | 'refuse' | 'never' } = { evict: 'ok' };
		let calls = 0;
		const backend: VaryBackend<string> = {
			...inner,
			evict: (sel) => {
				calls++;
				return mode.evict === 'ok'
					? inner.evict(sel)
					: mode.evict === 'refuse'
						? refuse()
						: never();
			}
		};
		return { backend, mode, calls: () => calls };
	}
	beforeEach(() => {
		vi.useFakeTimers({
			toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date']
		});
		vi.setSystemTime(1_000_000);
	});
	const tick = () => vi.setSystemTime(Date.now() + 1);

	it('a GET after an evict the backend refused is not served the page from before it, and a render after it is stored and served (#3200)', async () => {
		const a = answering();
		const t = store({ backend: a.backend });
		await stored(t, 'a', 'before');
		tick();
		a.mode.evict = 'refuse';
		await t.store.evict({ resource: RES }).catch(() => {});
		a.mode.evict = 'ok';
		tick();
		const after = await t.get(visit('a'));
		const served = is_hit(after, 'before');
		if (!served) await ticket(after).settle('after', reads('a'), []);
		expect([served, await t.get(visit('a'))]).toEqual([
			false,
			{ hit: 'after', walk: [['f', 'a']] }
		]);
	});

	it('a tag clear the backend refused hides the pages that carry that tag, and still serves a page tagged only with another (#3214)', async () => {
		const a = answering();
		const t = store({ backend: a.backend });
		await ticket(await t.get(visit('a'))).settle('tagged a', reads('a'), ['ta']);
		await ticket(await t.get(visit('b'))).settle('tagged b', reads('b'), ['tb']);
		tick();
		a.mode.evict = 'refuse';
		await t.store.evict({ tags: ['ta'] }).catch(() => {});
		a.mode.evict = 'ok';
		expect([
			is_hit(await t.get(visit('a')), 'tagged a'),
			is_hit(await t.get(visit('b')), 'tagged b')
		]).toEqual([false, true]);
	});

	it('a tag clear the backend refused hides a page stored without its tags (written before entries carried them), whatever its tags were (#3214)', async () => {
		const a = answering();
		const untagged: VaryBackend<string> = {
			...a.backend,
			get: async (k) => {
				const e = await a.backend.get(k);
				if (e === null || e.kind !== 'leaf') return e;
				const { tags: _, ...old } = e as typeof e & { tags?: unknown };
				return old as typeof e;
			}
		};
		const t = store({ backend: untagged });
		await ticket(await t.get(visit('b'))).settle('tagged b', reads('b'), ['tb']);
		tick();
		a.mode.evict = 'refuse';
		await t.store.evict({ tags: ['ta'] }).catch(() => {});
		a.mode.evict = 'ok';
		expect(is_hit(await t.get(visit('b')), 'tagged b')).toBe(false);
	});

	it('a tag clear the backend confirms after one it refused serves that tag’s pages stored after it again (#3214)', async () => {
		const a = answering();
		const t = store({ backend: a.backend });
		await ticket(await t.get(visit('a'))).settle('before', reads('a'), ['ta']);
		tick();
		a.mode.evict = 'refuse';
		await t.store.evict({ tags: ['ta'] }).catch(() => {});
		a.mode.evict = 'ok';
		tick();
		await t.store.evict({ tags: ['ta'] });
		tick();
		const after = await t.get(visit('a'));
		if (!is_hit(after, 'before')) await ticket(after).settle('after', reads('a'), ['ta']);
		expect(await t.get(visit('a'))).toEqual({ hit: 'after', walk: [['f', 'a']] });
	});

	it('an evict whose backend call never answers settles within 2 s, and a GET after it is not served the page from before it (#3200, #3202)', async () => {
		const a = answering();
		const t = store({ backend: a.backend });
		await stored(t, 'a', 'before');
		tick();
		a.mode.evict = 'never';
		let settled = false;
		void t.store
			.evict({ resource: RES })
			.catch(() => {})
			.then(() => (settled = true));
		await vi.advanceTimersByTimeAsync(2_100);
		expect([settled, is_hit(await t.get(visit('a')), 'before')]).toEqual([true, false]);
	});

	it('a GET after a stale write whose take-back the backend refused is not served the stale write (#3201)', async () => {
		const inner = answering();
		const g = gated(inner.backend);
		const t = store({ backend: g.backend });
		const tk = ticket(await t.get(visit('a')));
		const kept = tk.settle('stale', reads('a'), []);
		await flush();
		tick();
		await t.store.evict({ resource: RES });
		inner.mode.evict = 'refuse';
		for (const p of g.puts.splice(0)) p.go();
		await kept;
		await flush();
		await vi.advanceTimersByTimeAsync(COMMIT_TIMEOUT_MS * 2);
		inner.mode.evict = 'ok';
		expect(is_hit(await t.get(visit('a')), 'stale')).toBe(false);
	});

	it('an evict whose backend call never answers stops holding the resource once the TTL passed: a render is stored and served (#3202)', async () => {
		const a = answering();
		const t = store({ backend: a.backend });
		a.mode.evict = 'never';
		void t.store.evict({ resource: RES }).catch(() => {});
		await vi.advanceTimersByTimeAsync(TTL + 1);
		a.mode.evict = 'ok';
		const tk = ticket(await t.get(visit('a')));
		await tk.settle('after the ttl', reads('a'), []);
		expect([ticket_stored(tk), await t.get(visit('a'))]).toEqual([
			true,
			{ hit: 'after the ttl', walk: [['f', 'a']] }
		]);
	});

	it('an evict of three tags is one backend call, so it waits on the backend once, not once per tag', async () => {
		const a = answering();
		const t = store({ backend: a.backend });
		await t.store.evict({ tags: ['s:a', 's:b', 's:c'] });
		expect(a.calls()).toBe(1);
	});

	it('renders while the backend refuses every put and evict leave no evict held', async () => {
		const a = answering();
		a.mode.evict = 'refuse';
		const t = store({ backend: { ...a.backend, put: refuse } });
		for (let i = 0; i < 50; i++) {
			const tk = ticket(await t.get(visit(`v${i}`)));
			await tk.settle('x', reads(`v${i}`), []).catch(() => {});
			tick();
		}
		await vi.advanceTimersByTimeAsync(COMMIT_TIMEOUT_MS * 2);
		expect(t.store.evicts_running()).toBe(0);
	});

	it('a GET is not served a stale page whose put was said failed and landed after its take-back’s last evict (#3089)', async () => {
		const inner = answering();
		const g = gated(inner.backend);
		const t = store({ backend: g.backend });
		const tk = ticket(await t.get(visit('a')));
		const kept = tk.settle('stale', reads('a'), []);
		await flush();
		tick();
		await t.store.evict({ resource: RES });
		// the client gives up on every put (a timeout): it may still be in flight on the server
		const lost = g.puts.splice(0);
		for (const p of lost) p.fail(new Error('ETIMEDOUT'));
		await kept;
		await flush();
		await vi.advanceTimersByTimeAsync(COMMIT_TIMEOUT_MS * 2);
		expect(t.store.evicts_running()).toBe(0);
		// the take-back's evicts answered; now the puts land on the server
		for (const p of lost) await inner.backend.put(p.key, p.entry, p.o);
		tick();
		expect(is_hit(await t.get(visit('a')), 'stale')).toBe(false);
	});

	it('a late answer to a take-back’s first evict does not clear the doubt its second, refused evict left (#3253)', async () => {
		const inner = memory_backend<string>();
		const answers: (() => void)[] = [];
		const mode: { evict: 'ok' | 'late' | 'refuse' } = { evict: 'ok' };
		const g = gated({
			...inner,
			evict: (sel) => {
				if (mode.evict === 'refuse') return refuse();
				const done = inner.evict(sel);
				return mode.evict === 'ok'
					? done
					: new Promise((resolve) => answers.push(() => resolve(done)));
			}
		});
		const t = store({ backend: g.backend });
		const tk = ticket(await t.get(visit('a')));
		const kept = tk.settle('stale', reads('a'), []);
		await flush();
		tick();
		await t.store.evict({ resource: RES });
		// the commit ends with its puts out: the take-back's first evict runs, and its answer is late
		mode.evict = 'late';
		await vi.advanceTimersByTimeAsync(COMMIT_TIMEOUT_MS * 2 + evict_deadline(false));
		expect(answers.length).toBe(1);
		// the puts land after that evict ran; the take-back's second evict is refused
		mode.evict = 'refuse';
		for (const p of g.puts.splice(0)) p.go();
		await kept;
		await flush();
		// the first evict's answer comes now: it ran before the puts landed
		mode.evict = 'ok';
		for (const answer of answers.splice(0)) answer();
		await flush();
		tick();
		expect(is_hit(await t.get(visit('a')), 'stale')).toBe(false);
	});
});

describe('an evict the backend did not confirm, past its first answer', () => {
	const refuse = async (): Promise<never> => {
		throw new Error('ERR connection reset');
	};
	const never = <T>(): Promise<T> => new Promise<T>(() => {});
	const is_hit = (got: Got<string> | typeof STALE, value: string): boolean =>
		got !== STALE && 'hit' in got && got.hit === value;
	const WEEK = 7 * 86_400_000;
	beforeEach(() => {
		vi.useFakeTimers({
			toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date']
		});
		vi.setSystemTime(1_000_000);
	});
	const tick = () => vi.setSystemTime(Date.now() + 1);

	it('a GET a day after an evict the backend refused is not served the page from before it, while that page’s week-long ttl runs (#3200)', async () => {
		const inner = memory_backend<string>();
		let refusing = false;
		const backend: VaryBackend<string> = {
			...inner,
			evict: (sel) => (refusing ? refuse() : inner.evict(sel))
		};
		const t = store({ backend, ttl: WEEK });
		await stored(t, 'a', 'before');
		tick();
		refusing = true;
		await t.store.evict({ resource: RES }).catch(() => {});
		const look = async (): Promise<boolean> => {
			const own = scope();
			const got = await t.get(visit('a'), own);
			own.close();
			return is_hit(got, 'before');
		};
		const soon = await look();
		await vi.advanceTimersByTimeAsync(86_400_000 + 1_000);
		expect([soon, await look()]).toEqual([false, false]);
	});

	it('an evict on a shared backend whose evict marks hang too settles within its 6 s, holds nothing after, and a GET is not served the page from before it (#3202)', async () => {
		const inner = memory_backend<string>();
		let hang = false;
		const backend: VaryBackend<string> = {
			...inner,
			caps: { ...inner.caps, shared: true },
			meta: {
				...inner.meta,
				get: (k) => (hang ? never<string | null>() : inner.meta.get(k)),
				put: (k, v, o) => (hang ? never<boolean>() : inner.meta.put(k, v, o))
			},
			evict: (sel) => (hang ? never() : inner.evict(sel))
		};
		const t = store({ backend });
		await stored(t, 'a', 'before');
		tick();
		hang = true;
		let settled = false;
		void t.store
			.evict({ resource: RES })
			.catch(() => {})
			.then(() => (settled = true));
		await vi.advanceTimersByTimeAsync(evict_deadline(true) + 100);
		hang = false;
		expect([settled, t.store.evicts_running(), is_hit(await t.get(visit('a')), 'before')]).toEqual([
			true,
			0,
			false
		]);
	});

	it('an evict whose backend call hangs settles when its store closes', async () => {
		const inner = memory_backend<string>();
		const t = store({ backend: { ...inner, evict: () => never() } });
		let settled = false;
		void t.store
			.evict({ resource: RES })
			.catch(() => {})
			.then(() => (settled = true));
		await flush();
		t.stores.scope.close();
		await flush();
		expect(settled).toBe(true);
	});

	it('an evict the backend refused rejects with the backend’s own error, and leaves no unhandled rejection', async () => {
		const unhandled: unknown[] = [];
		const hear = (reason: unknown): void => void unhandled.push(reason);
		process.on('unhandledRejection', hear);
		try {
			const inner = memory_backend<string>();
			const t = store({ backend: { ...inner, evict: refuse } });
			await expect(t.store.evict({ resource: RES })).rejects.toThrow('ERR connection reset');
			await new Promise<void>((r) => setImmediate(r));
		} finally {
			process.off('unhandledRejection', hear);
		}
		expect(unhandled).toEqual([]);
	});

	function marks_hanging(hang: 'get' | 'put') {
		const inner = memory_backend<string>();
		const sent: true[] = [];
		const backend: VaryBackend<string> = {
			...inner,
			caps: { ...inner.caps, shared: true },
			meta: {
				...inner.meta,
				get: (k) => (hang === 'get' ? never<string | null>() : inner.meta.get(k)),
				put: (k, v, o) => (hang === 'put' ? never<boolean>() : inner.meta.put(k, v, o))
			},
			evict: (sel) => {
				sent.push(true);
				return inner.evict(sel);
			}
		};
		return { backend, sent };
	}
	const gave_up_at = (): string =>
		`Error: the backend did not finish the evict within ${evict_deadline(true)} ms`;

	it('an evict whose mark read hangs is given up at its deadline, and sends the backend no evict', async () => {
		const m = marks_hanging('get');
		const out = store({ backend: m.backend })
			.store.evict({ resource: RES })
			.then(
				() => null,
				(e: unknown) => String(e)
			);
		await vi.advanceTimersByTimeAsync(evict_deadline(true) + 100);
		expect([await out, m.sent.length]).toEqual([gave_up_at(), 0]);
	});

	it('an evict whose mark write hangs is given up at its deadline, and sends the backend no evict', async () => {
		const m = marks_hanging('put');
		const out = store({ backend: m.backend })
			.store.evict({ resource: RES })
			.then(
				() => null,
				(e: unknown) => String(e)
			);
		await vi.advanceTimersByTimeAsync(evict_deadline(true) + 100);
		expect([await out, m.sent.length]).toEqual([gave_up_at(), 0]);
	});

	it('an evict whose mark write is refused as its deadline comes tries it no more, and sends the backend no evict', async () => {
		const inner = memory_backend<string>();
		let puts = 0;
		let sent = 0;
		const backend: VaryBackend<string> = {
			...inner,
			caps: { ...inner.caps, shared: true, keyWritesPerSec: 2 },
			meta: {
				...inner.meta,
				get: (k) =>
					new Promise((r) => setTimeout(() => r(inner.meta.get(k)), evict_deadline(true) - 50)),
				put: async () => {
					puts++;
					return false;
				}
			},
			evict: (sel) => {
				sent++;
				return inner.evict(sel);
			}
		};
		const out = store({ backend })
			.store.evict({ resource: RES })
			.then(
				() => null,
				(e: unknown) => String(e)
			);
		await vi.advanceTimersByTimeAsync(evict_deadline(true) + 1_000);
		expect([await out, puts, sent]).toEqual([gave_up_at(), 1, 0]);
	});

	function marks_hanging_after(hang: 'get' | 'put') {
		const inner = memory_backend<string>();
		let gets = 0;
		let puts = 0;
		let sent = 0;
		const backend: VaryBackend<string> = {
			...inner,
			caps: { ...inner.caps, shared: true },
			meta: {
				...inner.meta,
				get: (k) => (hang === 'get' && ++gets > 1 ? never<string | null>() : inner.meta.get(k)),
				put: (k, v, o) =>
					hang === 'put' && ++puts > 1 ? never<boolean>() : inner.meta.put(k, v, o)
			},
			evict: (sel) => {
				sent++;
				return inner.evict(sel);
			}
		};
		return { backend, sent: () => sent };
	}

	it('an evict whose backend answered but whose mark read after it hangs rejects at its deadline, saying the mark was not answered', async () => {
		const m = marks_hanging_after('get');
		const out = store({ backend: m.backend })
			.store.evict({ resource: RES })
			.then(
				() => null,
				(e: unknown) => String(e)
			);
		await vi.advanceTimersByTimeAsync(evict_deadline(true) + 100);
		expect([await out, m.sent()]).toEqual([
			expect.stringMatching(/the backend did not answer the evict mark .* in time/),
			1
		]);
	});

	it('an evict whose backend answered but whose done mark write hangs rejects at its deadline, saying the mark was not answered', async () => {
		const m = marks_hanging_after('put');
		const out = store({ backend: m.backend })
			.store.evict({ resource: RES })
			.then(
				() => null,
				(e: unknown) => String(e)
			);
		await vi.advanceTimersByTimeAsync(evict_deadline(true) + 100);
		expect([await out, m.sent()]).toEqual([
			expect.stringMatching(/the backend did not answer the evict mark .* in time/),
			1
		]);
	});

	it('evicts refused for many resources hold a bounded set of doubts, and still hide every page from before them', async () => {
		const inner = memory_backend<string>();
		let refusing = false;
		const backend: VaryBackend<string> = {
			...inner,
			evict: (sel) => (refusing ? refuse() : inner.evict(sel))
		};
		const t = store({ backend });
		const at = (i: number): Resource => ({ kind: 'page', id: `/p${i}`, host: 'h' });
		const get = (r: Resource) =>
			t.store.get_in(r, visit('a'), new AbortController().signal, scope());
		const first = ticket(await get(at(0)));
		await first.settle('before', reads('a'), []);
		tick();
		refusing = true;
		for (let i = 0; i < 5_000; i++) {
			await t.store.evict({ resource: at(i) }).catch(() => {});
			tick();
		}
		refusing = false;
		const held = t.store.doubts_held();
		const again = await get(at(0));
		const old = is_hit(again, 'before');
		if (!old) await ticket(again).settle('after', reads('a'), []);
		expect([held <= VARY_DOUBTS_MAX + 1, old, is_hit(await get(at(0)), 'after')]).toEqual([
			true,
			false,
			true
		]);
	});
});

/** A seeded run of one store against a backend whose evicts and evict marks answer, refuse, hang
 *  or answer late, as the run says, with renders, GETs and time passing between them. It checks
 *  that no GET is served a page rendered at or before an evict that settled unconfirmed, and that
 *  every evict settles within its deadline and holds nothing after. */
async function evict_run(seed: number): Promise<string | null> {
	let s = seed >>> 0 || 1;
	const rand = (): number => {
		s = (s + 0x6d2b79f5) >>> 0;
		let x = s;
		x = Math.imul(x ^ (x >>> 15), x | 1);
		x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
		return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
	};
	const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
	const shared = rand() < 0.5;
	const inner = memory_backend<string>();
	let mode: 'ok' | 'refuse' | 'hang' | 'late' = 'ok';
	const answer = <T>(work: () => Promise<T>): Promise<T> =>
		mode === 'ok'
			? work()
			: mode === 'refuse'
				? Promise.reject(new Error('ERR connection reset'))
				: mode === 'hang'
					? new Promise<T>(() => {})
					: new Promise<T>((r, j) => setTimeout(() => void work().then(r, j), 3_000));
	const backend: VaryBackend<string> = {
		...inner,
		caps: { ...inner.caps, shared },
		meta: {
			...inner.meta,
			get: (k) => answer(() => inner.meta.get(k)),
			put: (k, v, o) => answer(() => inner.meta.put(k, v, o))
		},
		evict: (sel) => answer(() => inner.evict(sel))
	};
	const t = store({ backend, ttl: 7 * 86_400_000 });
	const unconfirmed: { since: number; at: number }[] = [];
	const evicts: { since: number; settled: boolean }[] = [];
	const log: string[] = [`shared ${shared}`];
	for (let step = 0; step < 40; step++) {
		const op = pick(['render', 'render', 'evict', 'mode', 'time', 'time'] as const);
		if (op === 'mode') {
			mode = pick(['ok', 'ok', 'refuse', 'hang', 'late'] as const);
			log.push(`mode ${mode}`);
		} else if (op === 'time') {
			const ms = pick([1, 500, 2_500, 3_600_000, 2 * 86_400_000]);
			log.push(`time +${ms}`);
			await vi.advanceTimersByTimeAsync(ms);
		} else if (op === 'evict') {
			const sel: EvictSel = rand() < 0.7 ? { resource: RES } : { prefix: '/' };
			const e = { since: Date.now(), settled: false };
			evicts.push(e);
			log.push(`evict ${'resource' in sel ? 'resource' : 'prefix'} at ${e.since}`);
			void t.store.evict(sel).then(
				() => (e.settled = true),
				(error: unknown) => {
					e.settled = true;
					unconfirmed.push({ since: e.since, at: Date.now() });
					log.push(`evict at ${e.since} unconfirmed at ${Date.now()}: ${String(error)}`);
				}
			);
			await flush();
		} else {
			const f = pick(['a', 'b']);
			const box: { got: Got<string> | typeof STALE | null } = { got: null };
			const asked = Date.now();
			void t.get(visit(f)).then((g) => (box.got = g));
			await flush();
			for (let i = 0; box.got === null && i < 100; i++) await vi.advanceTimersByTimeAsync(100);
			const got = box.got;
			if (got === null) return `${log.join('; ')}: a GET of ${f} had no answer after 10 s`;
			if (got !== STALE && 'hit' in got) {
				const read = Number(got.hit.split('@')[1]);
				const before = unconfirmed.find((u) => read <= u.since && u.at <= asked)?.since;
				log.push(`get ${f}: hit ${got.hit}`);
				if (before !== undefined)
					return `${log.join('; ')}: served a page read at ${read}, at or before an evict at ${before} that settled unconfirmed`;
			} else if (got !== STALE) {
				const tk = 'open' in got ? got.open : got.alone;
				log.push(`get ${f}: ${tk === null ? 'a render with no ticket' : `render at ${asked}`}`);
				void tk?.settle(`${f}@${asked}`, reads(f), []).catch(() => {});
				await flush();
			}
		}
		for (const e of evicts)
			if (!e.settled && Date.now() - e.since > evict_deadline(shared) + 100)
				return `${log.join('; ')}: the evict at ${e.since} had not settled by ${Date.now()}`;
	}
	mode = 'ok';
	await vi.advanceTimersByTimeAsync(COMMIT_TIMEOUT_MS * 2 + 5_000);
	const held = t.store.evicts_running();
	t.stores.scope.close();
	vi.clearAllTimers();
	return held === 0 ? null : `${log.join('; ')}: ${held} evicts still held at the end`;
}

describe('a seeded run of renders, GETs and evicts the backend answers, refuses, hangs or answers late', () => {
	beforeEach(() => {
		vi.useFakeTimers({
			toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date']
		});
		vi.setSystemTime(1_000_000);
	});

	it('no GET is served a page from before an evict that settled unconfirmed, and every evict settles within its deadline, over 200 seeds', async () => {
		const failed: string[] = [];
		for (let seed = 1; seed <= 200; seed++) {
			vi.setSystemTime(1_000_000);
			const out = await evict_run(seed);
			if (out !== null) failed.push(`seed ${seed}: ${out}`);
		}
		expect(failed.slice(0, 3)).toEqual([]);
	}, 120_000);

	it('seed 1: a page rendered before an evict refused while the backend hung is not served two days later, within its week-long ttl', async () => {
		expect(await evict_run(1)).toBe(null);
	});

	it('seed 4: a page rendered in the same millisecond as an evict that hung is not served two days later', async () => {
		expect(await evict_run(4)).toBe(null);
	});

	it('seed 7: an evict on a shared backend whose marks hang settles within its deadline', async () => {
		expect(await evict_run(7)).toBe(null);
	});
});
