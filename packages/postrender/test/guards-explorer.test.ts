// Seeded orderings of postrender's store guards. One backend (a MemoryStore); the clients over it
// hold every call until the explorer moves it: a get reads (lands) at one step and answers at a
// later one, a put or an evict lands and answers at once, is refused, or never answers. Two pages,
// each with a tag of its own. A render opens its flight at one step, reading what the clears so far
// made, and ends at a later one, stamped then, as the server half stamps its page: a clear may come
// between. Renders on two hosts, clears by one tag or both, by URL and by prefix, posts, 2.1 s ticks,
// and new handles (the same client, or a new client to the same backend) interleave. Checked at
// every GET: a GET sent after a clear or a post of its page answered is never served a copy whose
// render read the page from before it. At the end: every clear and post answered (no wait hangs),
// and past the TTL, with hung calls still hung, a render of each page is stored and served (every
// guard ended). Pages a render did not keep are counted, never failed: losing a page is allowed,
// serving a stale one is not.
// OGYGIA_FUZZ_RUNS seeds per mode (300 by default), from OGYGIA_FUZZ_SEED (1).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { MemoryStore } from '../src/memory-store.ts';
import {
	install,
	reset_for_tests,
	store_render,
	store_hit,
	enter_flight,
	invalidate,
	invalidateWhere,
	invalidate_tags,
	self_evict,
	type Flight,
	type Runtime
} from '../src/registry.ts';
import type { PostrenderEntry, PostrenderStore } from '../src/types.ts';

const KEYS = ['/p/', '/q/'] as const;
type Key = (typeof KEYS)[number];
const TAG: Record<Key, string> = { '/p/': 's:p', '/q/': 's:q' };
/** The page TTL, and the guards' deadline with no server set up (the longest a page can have). */
const TTL = 86_400;
const RUNS = Number(process.env.OGYGIA_FUZZ_RUNS ?? 300);
const SEED = Number(process.env.OGYGIA_FUZZ_SEED ?? 1);

const page = (html: string): PostrenderEntry => ({
	kind: 'page',
	html,
	headers: { 'content-type': 'text/html' },
	created: Date.now()
});
const html_of = (e: PostrenderEntry | null) => (e?.kind === 'page' ? e.html : null);
/** The version of its page a render read, from its HTML (`v<version>-…`). */
const read_of = (html: string) => Number(/^v(\d+)-/.exec(html)![1]);
/** As the server half reads a hit: a copy past its TTL is a miss. */
const servable = (e: PostrenderEntry | null) =>
	e !== null && Date.now() - e.created < TTL * 1000 ? e : null;

function mulberry32(a: number) {
	return () => {
		a |= 0;
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** A call the explorer holds: `go` lands it and answers it (or refuses it). A get lands first, by
 *  itself (`read`), and answers at a later move. */
type Held = { op: string; read?: () => void; go: (ok: boolean) => Promise<void> };

function backend() {
	const mem = new MemoryStore();
	const held: Held[] = [];
	const hold = <T>(op: string, apply: () => Promise<T>): Promise<T> =>
		new Promise<T>((answer, refuse) => {
			held.push({
				op,
				go: async (ok) => {
					if (!ok) return refuse(new Error('ERR connection reset'));
					try {
						answer(await apply());
					} catch (e) {
						refuse(e);
					}
				}
			});
		});
	const get = (k: string): Promise<PostrenderEntry | null> =>
		new Promise((answer) => {
			let read: Promise<PostrenderEntry | null> | undefined;
			const call: Held = {
				op: 'get',
				read: () => {
					call.read = undefined;
					read = mem.get(k);
				},
				go: async () => answer(await (read ?? mem.get(k)))
			};
			held.push(call);
		});
	const client = (): PostrenderStore => ({
		get,
		put: (k, e, o) => hold('put', () => mem.put(k, e, o)),
		evict: (k) => hold('evict', () => mem.evict(k)),
		evictWhere: (f) => hold('prefix', () => mem.evictWhere(f)),
		evictByTag: (t) => hold('tag', () => mem.evictByTag(t))
	});
	return { held, client };
}

type Mode = { refuse: number; hang: number; swap: boolean };

async function explore(seed: number, mode: Mode, steps = 64) {
	reset_for_tests();
	const rnd = mulberry32(seed);
	const pick = <T>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)];
	const { held, client } = backend();
	let store = client();
	let runtime: Runtime = install({ store });
	const log: string[] = [];
	const stale: string[] = [];
	/** Each page's version: the invalidations of it started. */
	const ver: Record<Key, number> = { '/p/': 0, '/q/': 0 };
	/** Each page's newest version an invalidation that answered made. */
	const committed: Record<Key, number> = { '/p/': 0, '/q/': 0 };
	let n = 0;
	let lost = 0;
	const open: { key: Key; host: string; flight: Flight; read: number }[] = [];
	const waits: { what: string; done: boolean }[] = [];

	const start_render = (key: Key, host: string) => {
		const f = enter_flight(key, host);
		if (!('opened' in f)) return;
		open.push({ key, host, flight: f.opened, read: ver[key] });
		log.push(`render ${host} ${key} opens, reads v${ver[key]}`);
	};
	const end_render = () => {
		const r = open.splice(Math.floor(rnd() * open.length), 1)[0];
		if (!r) return;
		const html = `v${r.read}-r${++n}`;
		log.push(`render ${r.host} ${r.key} ends ${html}`);
		void store_render(runtime, r.key, page(html), { ttl: TTL, tags: [TAG[r.key]] }, r.flight).then(
			(kept) => {
				log.push(`  ${r.key} ${html} -> ${kept}`);
				if (kept !== 'kept') lost++;
				r.flight.settle({ stored: null });
			}
		);
	};
	const invalidation = (kind: 'tag' | 'tags' | 'url' | 'prefix' | 'post') => {
		const key = pick(KEYS)!;
		const keys: readonly Key[] = kind === 'tags' || kind === 'prefix' ? KEYS : [key];
		const made = keys.map((k) => [k, ++ver[k]] as const);
		const wait = { what: `${kind} ${made.map(([k, v]) => `${k}v${v}`).join(' ')}`, done: false };
		log.push(wait.what);
		waits.push(wait);
		const run =
			kind === 'tag' || kind === 'tags'
				? invalidate_tags(
						keys.map((k) => TAG[k]),
						runtime
					)
				: kind === 'url'
					? invalidate(key)
					: kind === 'prefix'
						? invalidateWhere({ prefix: '/' })
						: self_evict(runtime, key);
		void run.then(() => {
			wait.done = true;
			for (const [k, v] of made) committed[k] = Math.max(committed[k], v);
			log.push(`  ${wait.what} answered`);
		});
	};
	const get = () => {
		const key = pick(KEYS)!;
		const after = committed[key];
		log.push(`get ${key} sent (after v${after})`);
		void store_hit(runtime, key).then((e) => {
			const hit = html_of(servable(e));
			log.push(`  get ${key} -> ${hit} (after v${after})`);
			if (hit !== null && read_of(hit) < after)
				stale.push(`seed ${seed}: a GET of ${key} sent after v${after} answered was served ${hit}`);
		});
	};
	const move = async () => {
		if (!held.length) return;
		const i = Math.floor(rnd() * held.length);
		const call = held[i]!;
		if (call.read && rnd() < 0.5) {
			log.push('get reads');
			call.read();
			return;
		}
		held.splice(i, 1);
		const r = rnd();
		if (call.op !== 'get' && r < mode.hang) {
			log.push(`${call.op} never answers`);
			return;
		}
		const ok = call.op === 'get' || r >= mode.hang + mode.refuse;
		log.push(`${call.op} ${ok ? 'answers' : 'refused'}`);
		await call.go(ok);
	};
	const swap = () => {
		if (rnd() < 0.5) log.push('new handle, same client');
		else {
			store = client();
			log.push('new handle, new client to the same backend');
		}
		runtime = install({ store });
	};

	for (let s = 0; s < steps; s++) {
		const r = rnd();
		vi.setSystemTime(Date.now() + 1);
		if (r < 0.1) start_render(pick(KEYS)!, pick(['a', 'b'])!);
		else if (r < 0.18) end_render();
		else if (r < 0.21) invalidation('tag');
		else if (r < 0.23) invalidation('tags');
		else if (r < 0.25) invalidation('url');
		else if (r < 0.27) invalidation('prefix');
		else if (r < 0.31) invalidation('post');
		else if (r < 0.61) await move();
		else if (r < 0.67) {
			log.push('2.1 s pass');
			await vi.advanceTimersByTimeAsync(2_100);
		} else if (r < 0.71 && mode.swap) swap();
		else get();
		await vi.advanceTimersByTimeAsync(0);
	}
	while (open.length) end_render();
	// every call not hung lands and answers ok, and every deadline runs
	for (let g = 0; g < 100 && held.length; g++) {
		await held.shift()!.go(true);
		await vi.advanceTimersByTimeAsync(0);
	}
	await vi.advanceTimersByTimeAsync(3_000);
	const hung = waits.filter((w) => !w.done).map((w) => `seed ${seed}: ${w.what} never answered`);
	// past the TTL every guard has ended, hung calls or not
	await vi.advanceTimersByTimeAsync(TTL * 1000 + 1);
	const bounded: string[] = [];
	for (const key of KEYS) {
		const f = enter_flight(key, 'z');
		if (!('opened' in f)) continue;
		const final = `v${ver[key]}-final`;
		const done = store_render(runtime, key, page(final), { ttl: TTL, tags: [TAG[key]] }, f.opened);
		for (let g = 0; g < 10; g++) {
			while (held.length) await held.shift()!.go(true);
			await vi.advanceTimersByTimeAsync(0);
		}
		const r = await done;
		f.opened.settle({ stored: null });
		const hit = store_hit(runtime, key);
		while (held.length) await held.shift()!.go(true);
		const served = html_of(await hit);
		if (r !== 'kept' || served !== final)
			bounded.push(
				`seed ${seed}: past the TTL a render of ${key} was ${r} and a GET served ${served}`
			);
	}
	return { bad: [...stale, ...hung, ...bounded], log, lost };
}

const MODES: Record<string, Mode> = {
	'every call answers': { refuse: 0, hang: 0, swap: false },
	'30% refused': { refuse: 0.3, hang: 0, swap: false },
	'15% never answer, 15% refused': { refuse: 0.15, hang: 0.15, swap: false },
	'never answer, refused, and new handles': { refuse: 0.15, hang: 0.15, swap: true }
};

describe('store guards: seeded orderings', () => {
	let warn: ReturnType<typeof vi.spyOn>;
	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(1_000_000);
		warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	});
	afterEach(() => {
		warn.mockRestore();
		vi.useRealTimers();
		reset_for_tests();
	});
	for (const [name, mode] of Object.entries(MODES))
		it(`${name}: no GET after an answered clear or post is served the page from before it, no wait hangs, every guard ends by the TTL (${RUNS} seeds)`, async () => {
			const bad: string[] = [];
			let first: string[] | null = null;
			for (let i = 0; i < RUNS; i++) {
				const r = await explore(SEED + i * 7919, mode);
				if (r.bad.length && !first) first = r.log;
				bad.push(...r.bad);
			}
			expect({ bad: bad.slice(0, 5), log: first }).toEqual({ bad: [], log: null });
		}, 600_000);
});
